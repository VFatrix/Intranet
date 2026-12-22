import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { CreatedAccount } from "../src/lib/staff-import";

// Windows' Node file mode does not set an ACL. Create the file with a protected
// DACL and pass only its contents over stdin, never through the command line.
const windowsDirectoryCheck = String.raw`
$ErrorActionPreference = 'Stop'
$target = $env:AVEMEL_CREDENTIAL_EXPORT_PATH
$dir = [IO.Path]::GetDirectoryName($target)
$drive = [IO.DriveInfo]::new([IO.Path]::GetPathRoot($dir))
if ($drive.DriveType -ne 'Fixed' -or $drive.DriveFormat -ne 'NTFS') { exit 1 }
$sid = [Security.Principal.WindowsIdentity]::GetCurrent().User
$sidType = [Security.Principal.SecurityIdentifier]
$trusted = @($sid.Value, 'S-1-5-18', 'S-1-5-32-544')
$trustedParents = $trusted + 'S-1-5-80-956008885-3418522649-1831038044-1853292631-2271478464' # Windows TrustedInstaller
$unsafe = [Security.AccessControl.FileSystemRights]'Delete, DeleteSubdirectoriesAndFiles, ChangePermissions, TakeOwnership, WriteAttributes'
for ($parent = [IO.DirectoryInfo]::new($dir); $null -ne $parent; $parent = $parent.Parent) {
  if ($parent.Attributes -band [IO.FileAttributes]::ReparsePoint) { exit 1 }
  $parentAcl = $parent.GetAccessControl()
  if ($parentAcl.GetOwner($sidType).Value -notin $trustedParents) { exit 1 }
  foreach ($rule in $parentAcl.GetAccessRules($true, $true, $sidType)) {
    if ($rule.AccessControlType -eq 'Allow' -and $rule.IdentityReference.Value -notin $trustedParents -and
        !($rule.PropagationFlags -band [Security.AccessControl.PropagationFlags]::InheritOnly) -and
        ($rule.FileSystemRights -band $unsafe)) { exit 1 }
  }
}
$directoryAcl = [IO.Directory]::GetAccessControl($dir)
if (!$directoryAcl.AreAccessRulesProtected -or $directoryAcl.GetOwner($sidType) -ne $sid) { exit 1 }
foreach ($rule in $directoryAcl.GetAccessRules($true, $true, $sidType)) {
  if ($rule.AccessControlType -eq 'Allow' -and $rule.IdentityReference.Value -notin $trusted) { exit 1 }
}
function Assert-PrivateFile($stream) {
  $actual = $stream.GetAccessControl()
  $rules = @($actual.GetAccessRules($true, $true, $sidType))
  if (!$actual.AreAccessRulesProtected -or $actual.GetOwner($sidType) -ne $sid -or
      $rules.Count -ne 1 -or $rules[0].IdentityReference -ne $sid -or $rules[0].AccessControlType -ne 'Allow') {
    throw 'Unexpected credential export ACL'
  }
}
`;

const windowsWriter = windowsDirectoryCheck + String.raw`
$acl = [Security.AccessControl.FileSecurity]::new()
$acl.SetOwner($sid)
$acl.SetAccessRuleProtection($true, $false)
$acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($sid, 'FullControl', 'Allow'))
$rights = [Security.AccessControl.FileSystemRights]::Write -bor [Security.AccessControl.FileSystemRights]::ReadPermissions
$stream = [IO.FileStream]::new($target, 'CreateNew', $rights, 'None', 4096, 'None', $acl)
try {
  Assert-PrivateFile $stream
  [Console]::OpenStandardInput().CopyTo($stream)
  $stream.Flush($true)
} catch {
  $stream.SetLength(0)
  throw
} finally {
  $stream.Dispose()
}
`;

const windowsPendingCheck = windowsDirectoryCheck + String.raw`
if ([IO.File]::GetAttributes($target) -band [IO.FileAttributes]::ReparsePoint) { exit 1 }
$stream = [IO.File]::OpenRead($target)
try { Assert-PrivateFile $stream } finally { $stream.Dispose() }
`;

function runWindowsCheck(target: string, program: string, input?: Buffer): void {
  if (!process.env.SystemRoot || !/^[a-z]:\\/i.test(target) || target.slice(2).includes(":")) {
    throw new Error("Credential export requires a private local Windows directory.");
  }
  const powershell = path.join(process.env.SystemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  const result = spawnSync(powershell, ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(program, "utf16le").toString("base64")], {
    env: { ...process.env, AVEMEL_CREDENTIAL_EXPORT_PATH: target },
    input,
    stdio: ["pipe", "ignore", "ignore"],
    timeout: 30_000,
    windowsHide: true,
  });
  if (result.error || result.status !== 0) throw new Error("Private Windows credential export failed.");
}

function assertPrivatePosixDirectory(directory: string): void {
  const uid = process.geteuid?.();
  const info = fs.lstatSync(directory);
  if (uid === undefined || !info.isDirectory() || info.uid !== uid || (info.mode & 0o077) !== 0) {
    throw new Error("Credential export requires an owner-only directory.");
  }

  // A directory writable by another user can replace a child during export.
  // Sticky directories such as /tmp protect children owned by this user.
  let ancestor = path.dirname(directory);
  while (ancestor !== directory) {
    const parent = fs.lstatSync(ancestor);
    if (!parent.isDirectory() || (parent.uid !== uid && parent.uid !== 0) ||
        ((parent.mode & 0o022) !== 0 && (parent.mode & 0o1000) === 0)) {
      throw new Error("Credential export requires a private directory with trusted parents.");
    }
    directory = ancestor;
    ancestor = path.dirname(directory);
  }
}

function requireIdentity(actual: fs.BigIntStats, expected: fs.BigIntStats): void {
  if (actual.ino === 0n || actual.ino !== expected.ino || actual.dev !== expected.dev) {
    throw new Error("Credential export path identity could not be verified.");
  }
}

function verifyDirectory(directory: string): fs.BigIntStats {
  const info = fs.lstatSync(directory, { bigint: true });
  if (!info.isDirectory() || path.relative(directory, fs.realpathSync.native(directory)) !== "") {
    throw new Error("Credential export requires a private directory without symlinks.");
  }
  if (process.platform !== "win32") assertPrivatePosixDirectory(directory);
  return info;
}

function requirePrivateFile(info: fs.BigIntStats): void {
  if (!info.isFile() || (process.platform !== "win32" &&
      (info.uid !== BigInt(process.geteuid!()) || (info.mode & 0o777n) !== 0o600n))) {
    throw new Error("Credential export file permissions could not be verified.");
  }
}

function verifyPending(pending: string, digest: string, identity?: fs.BigIntStats): fs.BigIntStats {
  const entry = fs.lstatSync(pending, { bigint: true });
  requirePrivateFile(entry);
  if (identity) requireIdentity(entry, identity);
  if (process.platform === "win32") runWindowsCheck(pending, windowsPendingCheck);
  const fd = fs.openSync(pending, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
  try {
    const opened = fs.fstatSync(fd, { bigint: true });
    requireIdentity(opened, entry);
    requirePrivateFile(opened);
    if (createHash("sha256").update(fs.readFileSync(fd)).digest("hex") !== digest) {
      throw new Error("Pending credential export content could not be verified.");
    }
    return opened;
  } finally {
    fs.closeSync(fd);
  }
}

export function stageCredentialExport(destination: string, accounts: CreatedAccount[]): () => void {
  if (path.extname(destination).toLowerCase() !== ".json") throw new Error("Credential exports require a .json path.");
  const directory = path.dirname(destination);
  const directoryIdentity = verifyDirectory(directory);
  if (fs.lstatSync(destination, { throwIfNoEntry: false })) throw new Error("Credential export already exists.");

  const pending = `${destination}.pending`;
  const data = Buffer.from(JSON.stringify({ accounts }, null, 2) + "\n", "utf8");
  const digest = createHash("sha256").update(data).digest("hex");
  let written: fs.BigIntStats | undefined;
  if (process.platform === "win32") {
    runWindowsCheck(pending, windowsWriter, data);
  } else {
    const fd = fs.openSync(pending, "wx", 0o600);
    try {
      fs.fchmodSync(fd, 0o600);
      written = fs.fstatSync(fd, { bigint: true });
      requirePrivateFile(written);
      fs.writeFileSync(fd, data);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
  }
  requireIdentity(verifyDirectory(directory), directoryIdentity);
  const pendingIdentity = verifyPending(pending, digest, written);

  return () => {
    requireIdentity(verifyDirectory(directory), directoryIdentity);
    verifyPending(pending, digest, pendingIdentity);
    // A same-directory hard link publishes the completed file without replacing
    // another directory entry. Leave both names for the authorised operator to
    // remove because portable Node cannot unlink a pathname by verified handle.
    fs.linkSync(pending, destination);
    requireIdentity(verifyDirectory(directory), directoryIdentity);
    verifyPending(destination, digest, pendingIdentity);
  };
}
