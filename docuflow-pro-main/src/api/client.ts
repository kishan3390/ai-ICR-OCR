const API = import.meta.env.VITE_API_URL ?? "http://localhost:3000";

const TOKEN_KEY = "bah_token";

export function getToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setToken(t: string | null): void {
  if (!t) localStorage.removeItem(TOKEN_KEY);
  else localStorage.setItem(TOKEN_KEY, t);
}

export type UserRole = "sales" | "ops" | "admin";

export interface AuthUser {
  id: string;
  email: string;
  role: UserRole;
  name?: string;
}

async function parseJson<T>(res: Response): Promise<T> {
  const text = await res.text();
  if (!text) return {} as T;
  return JSON.parse(text) as T;
}

export async function apiFetch<T>(
  path: string,
  init?: RequestInit & { json?: unknown }
): Promise<T> {
  const headers: Record<string, string> = {
    Accept: "application/json",
    ...(init?.headers as Record<string, string>),
  };
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  let body: BodyInit | undefined = init?.body as BodyInit | undefined;
  if (init?.json !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(init.json);
  }
  const res = await fetch(`${API}${path}`, { ...init, headers, body });
  if (!res.ok) {
    const err = await parseJson<{ error?: string }>(res).catch(() => ({}));
    throw new Error(err.error ?? res.statusText);
  }
  return parseJson<T>(res);
}

export async function loginRequest(email: string, password: string) {
  return apiFetch<{ token: string; user: AuthUser }>("/auth/login", {
    method: "POST",
    json: { email, password },
  });
}

export async function meRequest() {
  return apiFetch<{ user: AuthUser | null }>("/auth/me");
}

export interface ProjectDto {
  id: string;
  name: string;
  city: string;
}

export interface BookingListItem {
  id: string;
  reference: string;
  projectId: string;
  unit: string;
  agreementValue: number;
  bookingAmountReceived: number;
  paymentMode: string;
  taxCode: string;
  /** ISO string from server (Date) */
  possessionDate?: string;
  /** Source Details (channel partner) — optional on list/detail */
  sourceName?: string;
  sourceContact?: string;
  sourceReraId?: string;
  typology?: string;
  reraCarpetArea?: string;
  ebvtArea?: string;
  unitFloor?: string;
  carParking?: string;
  unitFundingSource?: string;
  unitPossessionDateText?: string;
  validationOutcome: string;
  /** Post-sync SFDC / CRM checks: pending until synced, then pass/failed */
  sfdcValidationOutcome?: string;
  bookingStatus?: string;
  isNri?: boolean;
  applicantNames?: string[];
  openExceptionsCount?: number;
  createdAt?: string;
  updatedAt?: string;
  project: ProjectDto | null;
  validationRun: {
    overallOutcome: string;
    steps: Array<{ key: string; status: string; messages: string[]; ruleIds: string[] }>;
  } | null;
}

export async function listBookings(outcome?: string) {
  const q = outcome ? `?outcome=${encodeURIComponent(outcome)}` : "";
  return apiFetch<{ bookings: BookingListItem[] }>(`/bookings${q}`);
}

export async function getBooking(id: string) {
  return apiFetch<{
    booking: (BookingListItem & { possessionDate?: string }) & {
      applicants: Array<{
        id: string;
        fullName: string;
        pan?: string;
        phone?: string;
        phoneOverseas?: string;
        email?: string;
        address?: string;
        addressOverseas?: string;
        dob?: string;
        isNri?: boolean;
        sequence?: number;
      }>;
      documents: Array<{
        id: string;
        type: string;
        originalName: string;
        secureUrl: string;
        processingStatus: string;
        extractionConfidence: number;
        extractedFields: Record<string, { value?: string; confidence?: number }>;
        /** AI structured payload for validation (booking + applicant) */
        aiCanonical?: {
          booking?: Record<string, unknown>;
          applicant?: Record<string, unknown>;
        };
        extractionError?: string;
      }>;
      exceptions: Array<{ id: string; category: string; reason: string; ruleId: string; status: string }>;
    };
  }>(`/bookings/${id}`);
}

export async function listProjects() {
  return apiFetch<{ projects: ProjectDto[] }>("/projects");
}

export async function createBooking(body: {
  reference: string;
  projectId: string;
  unit: string;
  agreementValue?: number;
  bookingAmountReceived?: number;
  paymentMode?: string;
  taxCode?: string;
  isNri?: boolean;
  applicants?: Array<{
    fullName: string;
    pan?: string;
    phone?: string;
    phoneOverseas?: string;
    email?: string;
    dob?: string;
    address?: string;
    addressOverseas?: string;
    isNri?: boolean;
    sequence?: number;
  }>;
}) {
  return apiFetch<Record<string, unknown>>("/bookings", { method: "POST", json: body });
}

export async function updateApplicant(
  bookingId: string,
  applicantId: string,
  body: {
    fullName?: string;
    pan?: string;
    phone?: string;
    phoneOverseas?: string;
    email?: string;
    dob?: string;
    address?: string;
    addressOverseas?: string;
    isNri?: boolean;
  }
) {
  return apiFetch<{ ok: boolean; applicant: Record<string, unknown> }>(
    `/bookings/${bookingId}/applicants/${applicantId}`,
    { method: "PATCH", json: body }
  );
}

export async function uploadDocuments(bookingId: string, files: File[]) {
  const fd = new FormData();
  for (const f of files.slice(0, 100)) fd.append("files", f);
  const token = getToken();
  const res = await fetch(`${API}/bookings/${bookingId}/documents/bulk`, {
    method: "POST",
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    body: fd,
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error((err as { error?: string }).error ?? res.statusText);
  }
  return res.json() as Promise<{ documentIds: string[]; count: number }>;
}

export async function revalidateBooking(id: string) {
  return apiFetch<{ ok: boolean; validationOutcome?: string }>(`/bookings/${id}/revalidate`, {
    method: "POST",
  });
}

export async function demoResolveStep(bookingId: string, stepKey: string) {
  return apiFetch<{ ok: boolean; validationOutcome: string }>(`/bookings/${bookingId}/demo-resolve`, {
    method: "POST",
    json: { stepKey },
  });
}

export async function demoResolveException(bookingId: string, excId: string) {
  return apiFetch<{ ok: boolean; validationOutcome: string }>(`/bookings/${bookingId}/demo-resolve`, {
    method: "POST",
    json: { excId },
  });
}

export async function flagSignMismatch(id: string) {
  return apiFetch<{ ok: boolean }>(`/bookings/${id}/exceptions/sign-mismatch`, {
    method: "POST",
  });
}

export async function verifyBooking(id: string) {
  return apiFetch<{ ok: boolean }>(`/bookings/${id}/verify`, { method: "POST" });
}

export async function approveBooking(
  id: string,
  body: { rmName: string; feedbackSurveyComplete?: boolean; receiptSent?: boolean }
) {
  return apiFetch<{ ok: boolean }>(`/bookings/${id}/approve`, { method: "POST", json: body });
}

export async function deleteBooking(id: string) {
  return apiFetch<{ ok: boolean }>(`/bookings/${id}`, { method: "DELETE" });
}

export interface ExceptionDto {
  id: string;
  bookingId: string;
  bookingReference: string;
  bookingUnit: string;
  category: string;
  reason: string;
  ruleId: string;
  status: "open" | "resolved";
  resolvedAt?: string;
  resolvedBy?: string;
  resolutionNote?: string;
  createdAt?: string;
}

export async function listExceptions() {
  return apiFetch<{ exceptions: ExceptionDto[] }>("/exceptions");
}

export async function resolveException(id: string, note?: string) {
  return apiFetch<{ ok: boolean; status: string; remainingOpen: number }>(
    `/exceptions/${id}/resolve`,
    { method: "PATCH", json: { note } }
  );
}

export async function reopenException(id: string) {
  return apiFetch<{ ok: boolean; status: string }>(`/exceptions/${id}/reopen`, { method: "PATCH" });
}

export type BatchIntakeResult = {
  bookingId: string;
  reference: string;
  documentId: string;
  originalName: string;
};

export async function resetDemoData() {
  return apiFetch<{
    ok: boolean;
    deleted: Record<string, number>;
  }>("/admin/reset-demo", { method: "POST" });
}

export async function batchAutoIntake(projectId: string | undefined, files: File[]) {
  const fd = new FormData();
  if (projectId) fd.append("projectId", projectId);
  for (const f of files.slice(0, 100)) fd.append("files", f);
  const token = getToken();
  const res = await fetch(`${API}/intake/batch`, {
    method: "POST",
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    body: fd,
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error((err as { error?: string }).error ?? res.statusText);
  }
  return res.json() as Promise<{
    count: number;
    projectId: string;
    projectName: string;
    results: BatchIntakeResult[];
  }>;
}
