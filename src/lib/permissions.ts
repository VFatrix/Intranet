import type { Role } from "./types";

export function canViewAllEmployees(role: Role): boolean {
  return role === "ADMIN" || role === "MANAGER";
}

export function canViewConfidentialEmployeeData(
  role: Role
): boolean {
  return role === "ADMIN";
}

export function canManageEmployees(role: Role): boolean {
  return role === "ADMIN";
}

export function canResetEmployeePasswords(
  role: Role
): boolean {
  return role === "ADMIN";
}

export function canReviewTakeOn(role: Role): boolean {
  return role === "ADMIN";
}

export function canManageLeave(role: Role): boolean {
  return role === "ADMIN" || role === "MANAGER";
}

export function canManageAttendance(role: Role): boolean {
  return role === "ADMIN" || role === "MANAGER";
}

export function canManageLoans(role: Role): boolean {
  return role === "ADMIN";
}

export function canManageSettings(role: Role): boolean {
  return role === "ADMIN";
}