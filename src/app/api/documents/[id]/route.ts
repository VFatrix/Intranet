import { NextResponse } from "next/server";
import { currentUser } from "@/lib/auth";
import { documentById, readFile } from "@/lib/documents";
import { documentAccess } from "@/lib/document-access";

/**
 * Documents are never served as static files — every download runs through
 * this check, so a payslip or a warning letter cannot be reached by guessing
 * a URL.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await currentUser();
  if (documentAccess(user, null) === "unauthenticated") {
    return new NextResponse("Not signed in", { status: 401 });
  }

 const { id } = await params;
const documentId = Number(id);

if (!Number.isSafeInteger(documentId) || documentId <= 0) {
  return new NextResponse("Not found", { status: 404 });
}

const doc = documentById(documentId);
  if (!doc) return new NextResponse("Not found", { status: 404 });
  if (documentAccess(user, doc) !== "allowed") return new NextResponse("Not found", { status: 404 });

  try {
    const body = readFile(doc);
    return new NextResponse(new Uint8Array(body), {
      headers: {
        "Content-Type": doc.mime_type,
        // inline so a phone previews a PDF or photo rather than downloading it
        "Content-Disposition": `inline; filename="${doc.original_name.replace(/"/g, "")}"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    return new NextResponse("The file is missing from storage.", { status: 410 });
  }
}
