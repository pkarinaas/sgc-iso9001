import {
  handleApproveGoogleDocRequest,
  type ApproveAdminClient,
  type ApproveCallerClient,
  type ApproveGoogleDocDependencies,
  type DocumentApproveUpdatePayload,
} from "./index.ts";
import {
  CORS_HEADERS,
  type DocumentApprovalRecord,
  type DrivePermissionEntry,
  PDF_MAGIC_BYTES,
  PDF_MIME_TYPE,
  READ_ONLY_REASON,
  type UserAccessRecord,
} from "./helpers.ts";

function assert(condition: boolean, message: string): void {
  if (!condition) {
    throw new Error(message);
  }
}

function assertEquals<T>(actual: T, expected: T, message?: string): void {
  if (actual !== expected) {
    throw new Error(
      `${message ?? "Assertion failed"}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`,
    );
  }
}

function createMockEnv(
  overrides: Record<string, string | undefined> = {},
): (key: string) => string | undefined {
  const base: Record<string, string | undefined> = {
    SUPABASE_URL: "https://mock-project.supabase.co",
    SUPABASE_SERVICE_ROLE_KEY: "mock-service-role-secret-key",
    SUPABASE_ANON_KEY: "mock-anon-key",
    GOOGLE_CLIENT_ID: "mock-google-client-id",
    GOOGLE_CLIENT_SECRET: "super-secret-client-value",
    GOOGLE_REFRESH_TOKEN: "super-secret-refresh-token",
    GOOGLE_DRIVE_FOLDER_ID: "approved-folder-123",
  };
  const merged = { ...base, ...overrides };
  return (key: string) => merged[key];
}

function createValidPdfBytes(): Uint8Array {
  const header = new Uint8Array([
    PDF_MAGIC_BYTES[0],
    PDF_MAGIC_BYTES[1],
    PDF_MAGIC_BYTES[2],
    PDF_MAGIC_BYTES[3],
    PDF_MAGIC_BYTES[4],
  ]);
  const rest = new TextEncoder().encode("1.7\n%Mock Official SGC ISO 9001 PDF\n%%EOF");
  const combined = new Uint8Array(header.length + rest.length);
  combined.set(header, 0);
  combined.set(rest, header.length);
  return combined;
}

function createApproverProfile(
  overrides: Partial<UserAccessRecord> = {},
): UserAccessRecord {
  return {
    id: "user-approver-1",
    email: "approver@lab.com",
    is_active: true,
    assigned_processes: ["quimica_clinica"],
    process_area: null,
    roles: null,
    user_roles: [{ roles: { name: "APPROVER" } }],
    ...overrides,
  };
}

function createReviewedDocxRecord(
  overrides: Partial<DocumentApprovalRecord> = {},
): DocumentApprovalRecord {
  return {
    id: 42,
    code: "PE-02",
    title: "Procedimiento Analítico",
    version: 1,
    status: "REVIEWED",
    process_area: "quimica_clinica",
    source_format: "DOCX",
    file_url: null,
    google_doc_id: "gdoc-42",
    google_doc_url: "https://docs.google.com/document/d/gdoc-42/edit",
    drive_file_id: null,
    docx_drive_file_id: null,
    ...overrides,
  };
}

interface RecordedFetchCall {
  url: string;
  method: string;
  headers: Record<string, string>;
  bodyText: string;
}

function createMockFetchHarness(
  options: {
    tokenStatus?: number;
    tokenBody?: Record<string, unknown>;
    pdfExportStatus?: number;
    pdfExportBytes?: Uint8Array;
    pdfExportErrorMessage?: string;
    driveUploadStatus?: number;
    driveUploadBody?: Record<string, unknown>;
    pdfContentRestrictionStatus?: number;
    pdfContentRestrictionError?: string;
    docContentRestrictionStatus?: number;
    docContentRestrictionError?: string;
    permissionsListStatus?: number;
    permissionsListError?: string;
    permissions?: DrivePermissionEntry[];
    permissionPatchFailures?: Record<string, { status: number; message: string }>;
  } = {},
): {
  fetchFn: typeof fetch;
  calls: RecordedFetchCall[];
} {
  const calls: RecordedFetchCall[] = [];
  const docRecordId = "gdoc-42";
  const pdfDriveId =
    (typeof options.driveUploadBody?.id === "string" && options.driveUploadBody.id) ||
    "drive-pdf-999";

  const fetchFn: typeof fetch = (
    input: string | URL | Request,
    init?: RequestInit,
  ) => {
    const url =
      typeof input === "string"
        ? input
        : input instanceof URL
        ? input.toString()
        : input.url;
    const method = (init?.method ?? "GET").toUpperCase();
    const headerEntries: Record<string, string> = {};
    if (init?.headers) {
      new Headers(init.headers).forEach((v, k) => {
        headerEntries[k.toLowerCase()] = v;
      });
    }

    let bodyText = "";
    if (typeof init?.body === "string") {
      bodyText = init.body;
    } else if (init?.body instanceof ArrayBuffer) {
      bodyText = new TextDecoder().decode(new Uint8Array(init.body));
    } else if (ArrayBuffer.isView(init?.body)) {
      bodyText = new TextDecoder().decode(
        new Uint8Array(init.body.buffer, init.body.byteOffset, init.body.byteLength),
      );
    }

    calls.push({ url, method, headers: headerEntries, bodyText });

    // 1. OAuth2 token exchange
    if (url.startsWith("https://oauth2.googleapis.com/token")) {
      const status = options.tokenStatus ?? 200;
      const body = options.tokenBody ?? {
        access_token: "mock-access-token-secret",
      };
      return Promise.resolve(
        new Response(JSON.stringify(body), {
          status,
          headers: { "Content-Type": "application/json" },
        }),
      );
    }

    // 2. Drive export
    if (url.includes("/export?")) {
      const status = options.pdfExportStatus ?? 200;
      if (status >= 400) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              error: { message: options.pdfExportErrorMessage ?? "Export failed" },
            }),
            { status, headers: { "Content-Type": "application/json" } },
          ),
        );
      }
      const bytes = options.pdfExportBytes ?? createValidPdfBytes();
      return Promise.resolve(
        new Response(bytes.slice().buffer, {
          status,
          headers: { "Content-Type": PDF_MIME_TYPE },
        }),
      );
    }

    // 3. Drive multipart upload
    if (url.startsWith("https://www.googleapis.com/upload/drive/v3/files")) {
      const status = options.driveUploadStatus ?? 200;
      const body = options.driveUploadBody ?? {
        id: pdfDriveId,
        name: "[PE-02] Procedimiento Analítico (v01).pdf",
      };
      return Promise.resolve(
        new Response(JSON.stringify(body), {
          status,
          headers: { "Content-Type": "application/json" },
        }),
      );
    }

    // 4. Drive permissions list
    if (url.includes("/permissions?") && method === "GET") {
      const status = options.permissionsListStatus ?? 200;
      if (status >= 400) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              error: { message: options.permissionsListError ?? "Permissions denied" },
            }),
            { status, headers: { "Content-Type": "application/json" } },
          ),
        );
      }
      const permissions = options.permissions ?? [
        { id: "perm-owner", type: "user", role: "owner", emailAddress: "owner@lab.com" },
        { id: "perm-writer", type: "user", role: "writer", emailAddress: "editor@lab.com" },
        { id: "perm-commenter", type: "user", role: "commenter", emailAddress: "rev@lab.com" },
        { id: "perm-reader", type: "user", role: "reader", emailAddress: "reader@lab.com" },
      ];
      return Promise.resolve(
        new Response(JSON.stringify({ permissions }), {
          status,
          headers: { "Content-Type": "application/json" },
        }),
      );
    }

    // 5. Drive permission downgrade PATCH
    if (url.includes("/permissions/") && method === "PATCH") {
      const matchedId = Object.keys(options.permissionPatchFailures ?? {}).find((id) =>
        url.includes(`/permissions/${encodeURIComponent(id)}`),
      );
      if (matchedId) {
        const failure = options.permissionPatchFailures![matchedId];
        return Promise.resolve(
          new Response(JSON.stringify({ error: { message: failure.message } }), {
            status: failure.status,
            headers: { "Content-Type": "application/json" },
          }),
        );
      }
      return Promise.resolve(
        new Response(JSON.stringify({ role: "reader" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );
    }

    // 6. Drive contentRestrictions PATCH (archived PDF vs original Google Doc)
    if (url.includes("/drive/v3/files/") && method === "PATCH") {
      const isArchivedPdf = url.includes(`/${encodeURIComponent(pdfDriveId)}?`);
      const status = isArchivedPdf
        ? (options.pdfContentRestrictionStatus ?? 200)
        : (options.docContentRestrictionStatus ?? 200);
      const errMessage = isArchivedPdf
        ? (options.pdfContentRestrictionError ?? "PDF restriction denied")
        : (options.docContentRestrictionError ?? "Doc restriction denied");

      if (status >= 400 && url.includes(docRecordId) === false && !isArchivedPdf) {
        return Promise.resolve(
          new Response(JSON.stringify({ error: { message: errMessage } }), {
            status,
            headers: { "Content-Type": "application/json" },
          }),
        );
      }

      if (status >= 400) {
        return Promise.resolve(
          new Response(JSON.stringify({ error: { message: errMessage } }), {
            status,
            headers: { "Content-Type": "application/json" },
          }),
        );
      }

      return Promise.resolve(
        new Response(JSON.stringify({ id: isArchivedPdf ? pdfDriveId : docRecordId }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );
    }

    return Promise.resolve(new Response("Not Found", { status: 404 }));
  };

  return { fetchFn, calls };
}

interface MockAdminTracker {
  adminClient: ApproveAdminClient;
  uploadedStoragePaths: { path: string; bytes: Uint8Array }[];
  removedStoragePaths: string[];
  recordedSyncErrors: { documentId: number; message: string }[];
}

function createMockAdminClient(
  overrides: Partial<{
    userId: string | null;
    authError: string | null;
    callerProfile: UserAccessRecord | null;
    callerError: string | null;
    document: DocumentApprovalRecord | null;
    documentError: string | null;
    storageUploadError: string | null;
    storagePublicUrl: string | null;
  }> = {},
): MockAdminTracker {
  const userId = "userId" in overrides ? overrides.userId : "user-approver-1";
  const callerProfile: UserAccessRecord | null =
    "callerProfile" in overrides
      ? (overrides.callerProfile ?? null)
      : createApproverProfile();
  const documentRecord: DocumentApprovalRecord | null =
    "document" in overrides
      ? (overrides.document ?? null)
      : createReviewedDocxRecord();

  const uploadedStoragePaths: { path: string; bytes: Uint8Array }[] = [];
  const removedStoragePaths: string[] = [];
  const recordedSyncErrors: { documentId: number; message: string }[] = [];

  const adminClient: ApproveAdminClient = {
    auth: {
      getUser: (_jwt: string) =>
        Promise.resolve({
          data: { user: userId ? { id: userId } : null },
          error: overrides.authError ? { message: overrides.authError } : null,
        }),
    },
    getCallerProfile: (_id: string) =>
      Promise.resolve({
        data: callerProfile,
        error: overrides.callerError ? { message: overrides.callerError } : null,
      }),
    getDocumentById: (_docId: number) =>
      Promise.resolve({
        data: documentRecord,
        error: overrides.documentError ? { message: overrides.documentError } : null,
      }),
    uploadPdfToStorage: (path: string, pdfBytes: Uint8Array) => {
      uploadedStoragePaths.push({ path, bytes: pdfBytes });
      if (overrides.storageUploadError) {
        return Promise.resolve({
          publicUrl: null,
          error: overrides.storageUploadError,
        });
      }
      const publicUrl =
        overrides.storagePublicUrl ??
        `https://mock-project.supabase.co/storage/v1/object/public/sgc-files/${path}`;
      return Promise.resolve({ publicUrl, error: null });
    },
    removeStorageFile: (path: string) => {
      removedStoragePaths.push(path);
      return Promise.resolve();
    },
    recordSyncError: (documentId: number, message: string) => {
      recordedSyncErrors.push({ documentId, message });
      return Promise.resolve();
    },
  };

  return {
    adminClient,
    uploadedStoragePaths,
    removedStoragePaths,
    recordedSyncErrors,
  };
}

interface MockCallerTracker {
  createCallerClient: ApproveGoogleDocDependencies["createCallerClient"];
  capturedJwt: string | null;
  approvedCalls: { documentId: number; payload: DocumentApproveUpdatePayload }[];
}

function createMockCallerTracker(
  outcome: {
    updated?: boolean;
    conflict?: boolean;
    error?: { message: string; code?: string } | null;
  } = {},
): MockCallerTracker {
  const tracker: MockCallerTracker = {
    capturedJwt: null,
    approvedCalls: [],
    createCallerClient: (_url: string, _apiKey: string, jwt: string): ApproveCallerClient => {
      tracker.capturedJwt = jwt;
      return {
        approveDocument: (documentId: number, payload: DocumentApproveUpdatePayload) => {
          tracker.approvedCalls.push({ documentId, payload });
          return Promise.resolve({
            updated: outcome.updated ?? true,
            conflict: outcome.conflict ?? false,
            error: outcome.error ?? null,
          });
        },
      };
    },
  };
  return tracker;
}

function createJsonRequest(
  body: unknown,
  authHeader: string | null = "Bearer valid-jwt-token",
  method = "POST",
): Request {
  const headers = new Headers();
  if (authHeader !== null) {
    headers.set("Authorization", authHeader);
  }
  headers.set("Content-Type", "application/json");
  return new Request(
    "https://mock-project.supabase.co/functions/v1/approve-google-doc",
    {
      method,
      headers,
      body: method === "GET" || method === "OPTIONS" ? undefined : JSON.stringify(body),
    },
  );
}

Deno.test("approve-google-doc: OPTIONS preflight returns 200 with CORS headers and GET returns 405", async () => {
  const optionsResp = await handleApproveGoogleDocRequest(
    new Request("https://mock-project.supabase.co/functions/v1/approve-google-doc", {
      method: "OPTIONS",
    }),
  );
  assertEquals(optionsResp.status, 200);
  assertEquals(
    optionsResp.headers.get("Access-Control-Allow-Origin"),
    CORS_HEADERS["Access-Control-Allow-Origin"],
  );
  assertEquals(
    optionsResp.headers.get("Access-Control-Allow-Methods"),
    CORS_HEADERS["Access-Control-Allow-Methods"],
  );

  const getResp = await handleApproveGoogleDocRequest(
    createJsonRequest(undefined, "Bearer valid-jwt", "GET"),
  );
  assertEquals(getResp.status, 405);
  const getJson = (await getResp.json()) as { code: string; error: string };
  assertEquals(getJson.code, "METHOD_NOT_ALLOWED");
  assert(getJson.error.includes("POST"), "Expected Spanish 405 error mentioning POST");
});

Deno.test("approve-google-doc: missing required environment secret returns 500 SERVER_MISCONFIGURED", async () => {
  const resp = await handleApproveGoogleDocRequest(
    createJsonRequest({ document_id: 42 }),
    {
      getEnv: createMockEnv({ GOOGLE_DRIVE_FOLDER_ID: undefined }),
    },
  );
  assertEquals(resp.status, 500);
  const body = (await resp.json()) as { code: string; error: string };
  assertEquals(body.code, "SERVER_MISCONFIGURED");
  assert(body.error.includes("configuración"), "Expected Spanish server configuration error");
});

Deno.test("approve-google-doc: missing/invalid Authorization header or expired JWT returns 401 UNAUTHORIZED", async () => {
  const adminTracker = createMockAdminClient({
    userId: null,
    authError: "JWT expired",
  });

  const missingHeaderResp = await handleApproveGoogleDocRequest(
    createJsonRequest({ document_id: 42 }, null),
    {
      getEnv: createMockEnv(),
      createAdminClient: () => adminTracker.adminClient,
    },
  );
  assertEquals(missingHeaderResp.status, 401);
  assertEquals(((await missingHeaderResp.json()) as { code: string }).code, "UNAUTHORIZED");

  const nonBearerResp = await handleApproveGoogleDocRequest(
    createJsonRequest({ document_id: 42 }, "Basic abc123"),
    {
      getEnv: createMockEnv(),
      createAdminClient: () => adminTracker.adminClient,
    },
  );
  assertEquals(nonBearerResp.status, 401);

  const expiredJwtResp = await handleApproveGoogleDocRequest(
    createJsonRequest({ document_id: 42 }, "Bearer expired-jwt"),
    {
      getEnv: createMockEnv(),
      createAdminClient: () => adminTracker.adminClient,
    },
  );
  assertEquals(expiredJwtResp.status, 401);
  assertEquals(((await expiredJwtResp.json()) as { code: string }).code, "UNAUTHORIZED");
});

Deno.test("approve-google-doc: rejects inactive user, READER, EDITOR, REVIEWER, and wrong-process APPROVER with 403 FORBIDDEN", async () => {
  const unauthorizedProfiles: UserAccessRecord[] = [
    createApproverProfile({ is_active: false }),
    createApproverProfile({ user_roles: [{ roles: { name: "READER" } }] }),
    createApproverProfile({ user_roles: [{ roles: { name: "EDITOR" } }] }),
    createApproverProfile({ user_roles: [{ roles: { name: "REVIEWER" } }] }),
    createApproverProfile({
      assigned_processes: ["hematologia"],
      user_roles: [{ roles: { name: "APPROVER" } }],
    }),
  ];

  for (const profile of unauthorizedProfiles) {
    const adminTracker = createMockAdminClient({ callerProfile: profile });
    const harness = createMockFetchHarness();
    const resp = await handleApproveGoogleDocRequest(
      createJsonRequest({ document_id: 42 }),
      {
        getEnv: createMockEnv(),
        fetchFn: harness.fetchFn,
        createAdminClient: () => adminTracker.adminClient,
      },
    );
    assertEquals(resp.status, 403);
    const body = (await resp.json()) as { code: string; error: string };
    assertEquals(body.code, "FORBIDDEN");
    assert(body.error.length > 0, "Expected non-empty Spanish 403 error message");
    assertEquals(harness.calls.length, 0, "Unauthorized caller must not call Google APIs");
  }
});

Deno.test("approve-google-doc: validates JSON body, positive document_id, existence, DOCX format, and REVIEWED state", async () => {
  const adminTracker = createMockAdminClient();

  const badJsonResp = await handleApproveGoogleDocRequest(
    new Request("https://mock-project.supabase.co/functions/v1/approve-google-doc", {
      method: "POST",
      headers: { Authorization: "Bearer valid-jwt" },
      body: "{not-valid-json",
    }),
    {
      getEnv: createMockEnv(),
      createAdminClient: () => adminTracker.adminClient,
    },
  );
  assertEquals(badJsonResp.status, 400);
  assertEquals(((await badJsonResp.json()) as { code: string }).code, "INVALID_JSON");

  for (const invalidId of [0, -5, 1.5, "abc", null, undefined]) {
    const invalidIdResp = await handleApproveGoogleDocRequest(
      createJsonRequest({ document_id: invalidId }),
      {
        getEnv: createMockEnv(),
        createAdminClient: () => adminTracker.adminClient,
      },
    );
    assertEquals(invalidIdResp.status, 400);
    assertEquals(
      ((await invalidIdResp.json()) as { code: string }).code,
      "INVALID_DOCUMENT_ID",
    );
  }

  const missingDocTracker = createMockAdminClient({ document: null });
  const missingDocResp = await handleApproveGoogleDocRequest(
    createJsonRequest({ document_id: 999 }),
    {
      getEnv: createMockEnv(),
      createAdminClient: () => missingDocTracker.adminClient,
    },
  );
  assertEquals(missingDocResp.status, 404);
  assertEquals(
    ((await missingDocResp.json()) as { code: string }).code,
    "DOCUMENT_NOT_FOUND",
  );

  for (const nonGoogleDoc of [
    createReviewedDocxRecord({ source_format: "PDF" }),
    createReviewedDocxRecord({ google_doc_id: null }),
    createReviewedDocxRecord({ google_doc_id: "   " }),
  ]) {
    const tracker = createMockAdminClient({ document: nonGoogleDoc });
    const resp = await handleApproveGoogleDocRequest(
      createJsonRequest({ document_id: 42 }),
      {
        getEnv: createMockEnv(),
        createAdminClient: () => tracker.adminClient,
      },
    );
    assertEquals(resp.status, 400);
    assertEquals(((await resp.json()) as { code: string }).code, "NOT_GOOGLE_DOC");
  }

  const draftTracker = createMockAdminClient({
    document: createReviewedDocxRecord({ status: "DRAFT" }),
  });
  const draftResp = await handleApproveGoogleDocRequest(
    createJsonRequest({ document_id: 42 }),
    {
      getEnv: createMockEnv(),
      createAdminClient: () => draftTracker.adminClient,
    },
  );
  assertEquals(draftResp.status, 409);
  assertEquals(
    ((await draftResp.json()) as { code: string }).code,
    "INVALID_DOCUMENT_STATUS",
  );

  const approvedTracker = createMockAdminClient({
    document: createReviewedDocxRecord({ status: "APPROVED" }),
  });
  const approvedResp = await handleApproveGoogleDocRequest(
    createJsonRequest({ document_id: 42 }),
    {
      getEnv: createMockEnv(),
      createAdminClient: () => approvedTracker.adminClient,
    },
  );
  assertEquals(approvedResp.status, 409);
  assertEquals(((await approvedResp.json()) as { code: string }).code, "ALREADY_APPROVED");
});

Deno.test("approve-google-doc: happy path exports single official PDF, uploads Storage + read-only Drive backup, locks original Google Doc, and commits atomic caller DB update", async () => {
  const fixedNow = new Date("2026-12-16T18:30:00.000Z");
  const expectedPdfBytes = createValidPdfBytes();
  const harness = createMockFetchHarness({
    pdfExportBytes: expectedPdfBytes,
  });
  const adminTracker = createMockAdminClient({
    callerProfile: createApproverProfile({
      id: "user-admin-1",
      assigned_processes: [],
      user_roles: [{ roles: { name: "ADMIN" } }],
    }),
    userId: "user-admin-1",
  });
  const callerTracker = createMockCallerTracker();

  const resp = await handleApproveGoogleDocRequest(
    createJsonRequest({ document_id: 42 }, "Bearer caller-jwt-xyz"),
    {
      getEnv: createMockEnv(),
      fetchFn: harness.fetchFn,
      createAdminClient: () => adminTracker.adminClient,
      createCallerClient: callerTracker.createCallerClient,
      now: () => fixedNow,
    },
  );

  assertEquals(resp.status, 200);
  const json = (await resp.json()) as Record<string, unknown>;
  assertEquals(json["document_id"], 42);
  assertEquals(json["status"], "APPROVED");
  assertEquals(
    json["file_url"],
    "https://mock-project.supabase.co/storage/v1/object/public/sgc-files/PE-02_Procedimiento_Analítico_v01.pdf",
  );
  assertEquals(json["drive_file_id"], "drive-pdf-999");
  assertEquals(json["docx_drive_file_id"], null);
  assertEquals(json["pdf_drive_name"], "[PE-02] Procedimiento Analítico (v01).pdf");
  assertEquals(json["pdf_read_only_applied"], true);
  assertEquals(json["read_only_applied"], true);
  assertEquals(json["permissions_downgraded"], 2);
  assertEquals((json["warnings"] as string[]).length, 0);

  // Verify single PDF export only (zero redundant DOCX exports)
  const exportCalls = harness.calls.filter((c) => c.url.includes("/export?"));
  assertEquals(exportCalls.length, 1);
  assert(
    exportCalls[0].url.includes(`mimeType=${encodeURIComponent(PDF_MIME_TYPE)}`),
    "Expected PDF export MIME type",
  );

  // Verify Storage upload path & exact bytes
  assertEquals(adminTracker.uploadedStoragePaths.length, 1);
  assertEquals(
    adminTracker.uploadedStoragePaths[0].path,
    "PE-02_Procedimiento_Analítico_v01.pdf",
  );
  assertEquals(
    adminTracker.uploadedStoragePaths[0].bytes.length,
    expectedPdfBytes.length,
  );
  assertEquals(adminTracker.removedStoragePaths.length, 0);

  // Verify single PDF Drive backup upload to GOOGLE_DRIVE_FOLDER_ID
  const uploadCalls = harness.calls.filter((c) =>
    c.url.startsWith("https://www.googleapis.com/upload/drive/v3/files"),
  );
  assertEquals(uploadCalls.length, 1);
  assert(
    uploadCalls[0].bodyText.includes("[PE-02] Procedimiento Analítico (v01).pdf"),
    "Drive upload metadata should include formatted PDF filename",
  );
  assert(
    uploadCalls[0].bodyText.includes("approved-folder-123"),
    "Drive upload metadata should target GOOGLE_DRIVE_FOLDER_ID",
  );

  // Verify contentRestrictions PATCH on both archived PDF and original Google Doc
  const pdfLockPatch = harness.calls.find(
    (c) => c.method === "PATCH" && c.url.includes("/drive/v3/files/drive-pdf-999?"),
  );
  assert(pdfLockPatch !== undefined, "Expected contentRestrictions PATCH on archived PDF");
  assert(
    pdfLockPatch!.bodyText.includes(READ_ONLY_REASON),
    "Archived PDF contentRestrictions should include ISO 9001 reason",
  );

  const docLockPatch = harness.calls.find(
    (c) => c.method === "PATCH" && c.url.includes("/drive/v3/files/gdoc-42?"),
  );
  assert(docLockPatch !== undefined, "Expected contentRestrictions PATCH on original Google Doc");
  assert(
    docLockPatch!.bodyText.includes(READ_ONLY_REASON),
    "Original Google Doc contentRestrictions should include ISO 9001 reason",
  );

  // Verify permission downgrades skipped owner and reader, patched writer and commenter
  const permPatches = harness.calls.filter(
    (c) => c.method === "PATCH" && c.url.includes("/permissions/"),
  );
  assertEquals(permPatches.length, 2);
  assert(
    permPatches.some((c) => c.url.includes("/permissions/perm-writer")),
    "Expected writer permission downgrade PATCH",
  );
  assert(
    permPatches.some((c) => c.url.includes("/permissions/perm-commenter")),
    "Expected commenter permission downgrade PATCH",
  );
  assert(
    permPatches.every((c) => c.bodyText === JSON.stringify({ role: "reader" })),
    "Expected all permission downgrades to set role=reader",
  );

  // Verify atomic caller DB update with caller JWT
  assertEquals(callerTracker.capturedJwt, "caller-jwt-xyz");
  assertEquals(callerTracker.approvedCalls.length, 1);
  const dbCall = callerTracker.approvedCalls[0];
  assertEquals(dbCall.documentId, 42);
  assertEquals(dbCall.payload.status, "APPROVED");
  assertEquals(dbCall.payload.drive_file_id, "drive-pdf-999");
  assertEquals(dbCall.payload.docx_drive_file_id, null);
  assertEquals(dbCall.payload.drive_sync_status, "SYNCED");
  assertEquals(dbCall.payload.drive_sync_error, null);
  assertEquals(dbCall.payload.drive_synced_at, "2026-12-16T18:30:00.000Z");
  assertEquals(dbCall.payload.updater_id, "user-admin-1");
});

Deno.test("approve-google-doc: active process-assigned APPROVER passes RBAC and succeeds", async () => {
  const harness = createMockFetchHarness();
  const adminTracker = createMockAdminClient({
    callerProfile: createApproverProfile({
      id: "user-proc-approver",
      assigned_processes: ["Quimica_Clinica"],
      user_roles: [{ roles: { name: "APPROVER" } }],
    }),
    userId: "user-proc-approver",
  });
  const callerTracker = createMockCallerTracker();

  const resp = await handleApproveGoogleDocRequest(
    createJsonRequest({ document_id: 42 }),
    {
      getEnv: createMockEnv(),
      fetchFn: harness.fetchFn,
      createAdminClient: () => adminTracker.adminClient,
      createCallerClient: callerTracker.createCallerClient,
    },
  );
  assertEquals(resp.status, 200);
  assertEquals(callerTracker.approvedCalls[0].payload.updater_id, "user-proc-approver");
});

Deno.test("approve-google-doc: non-fatal contentRestrictions errors emit Spanish warnings while still approving", async () => {
  const harness = createMockFetchHarness({
    pdfContentRestrictionStatus: 403,
    pdfContentRestrictionError: "Shared drive required",
    docContentRestrictionStatus: 403,
    docContentRestrictionError: "Unsupported on personal account",
    permissions: [
      { id: "perm-owner", type: "user", role: "owner", emailAddress: "owner@lab.com" },
      { id: "perm-writer", type: "user", role: "writer", emailAddress: "editor@lab.com" },
    ],
  });
  const adminTracker = createMockAdminClient();
  const callerTracker = createMockCallerTracker();

  const resp = await handleApproveGoogleDocRequest(
    createJsonRequest({ document_id: 42 }),
    {
      getEnv: createMockEnv(),
      fetchFn: harness.fetchFn,
      createAdminClient: () => adminTracker.adminClient,
      createCallerClient: callerTracker.createCallerClient,
    },
  );

  assertEquals(resp.status, 200);
  const body = (await resp.json()) as {
    status: string;
    pdf_read_only_applied: boolean;
    read_only_applied: boolean;
    permissions_downgraded: number;
    warnings: string[];
  };
  assertEquals(body.status, "APPROVED");
  assertEquals(body.pdf_read_only_applied, false);
  assertEquals(body.read_only_applied, true);
  assertEquals(body.permissions_downgraded, 1);
  assertEquals(body.warnings.length, 2);
  assert(
    body.warnings.some((w) => w.includes("al PDF respaldado en Google Drive")),
    "Expected warning for archived PDF content restriction",
  );
  assert(
    body.warnings.some((w) => w.includes("en Google Drive")),
    "Expected warning for original Google Doc content restriction",
  );
});

Deno.test("approve-google-doc: failing both contentRestrictions and permissions list emits manual lock warning without aborting approval", async () => {
  const harness = createMockFetchHarness({
    docContentRestrictionStatus: 403,
    permissionsListStatus: 403,
    permissionsListError: "Permission inspection blocked",
  });
  const adminTracker = createMockAdminClient();
  const callerTracker = createMockCallerTracker();

  const resp = await handleApproveGoogleDocRequest(
    createJsonRequest({ document_id: 42 }),
    {
      getEnv: createMockEnv(),
      fetchFn: harness.fetchFn,
      createAdminClient: () => adminTracker.adminClient,
      createCallerClient: callerTracker.createCallerClient,
    },
  );

  assertEquals(resp.status, 200);
  const body = (await resp.json()) as {
    read_only_applied: boolean;
    warnings: string[];
  };
  assertEquals(body.read_only_applied, false);
  assert(
    body.warnings.some((w) => w.includes("verificá sus permisos manualmente")),
    "Expected manual verification warning when both locks fail",
  );
});

Deno.test("approve-google-doc: rejects non-PDF export bytes and Drive export 500 with 502 while preserving REVIEWED", async () => {
  const invalidBytesHarness = createMockFetchHarness({
    pdfExportBytes: new TextEncoder().encode("<html>Not a PDF</html>"),
  });
  const tracker1 = createMockAdminClient();
  const callerTracker1 = createMockCallerTracker();

  const invalidMagicResp = await handleApproveGoogleDocRequest(
    createJsonRequest({ document_id: 42 }),
    {
      getEnv: createMockEnv(),
      fetchFn: invalidBytesHarness.fetchFn,
      createAdminClient: () => tracker1.adminClient,
      createCallerClient: callerTracker1.createCallerClient,
    },
  );
  assertEquals(invalidMagicResp.status, 502);
  assertEquals(
    ((await invalidMagicResp.json()) as { code: string }).code,
    "GOOGLE_EXPORT_FAILED",
  );
  assertEquals(tracker1.uploadedStoragePaths.length, 0);
  assertEquals(callerTracker1.approvedCalls.length, 0);
  assertEquals(tracker1.recordedSyncErrors.length, 1);

  const export500Harness = createMockFetchHarness({
    pdfExportStatus: 500,
    pdfExportErrorMessage: "Internal Drive Export Error",
  });
  const tracker2 = createMockAdminClient();
  const callerTracker2 = createMockCallerTracker();

  const export500Resp = await handleApproveGoogleDocRequest(
    createJsonRequest({ document_id: 42 }),
    {
      getEnv: createMockEnv(),
      fetchFn: export500Harness.fetchFn,
      createAdminClient: () => tracker2.adminClient,
      createCallerClient: callerTracker2.createCallerClient,
    },
  );
  assertEquals(export500Resp.status, 502);
  assertEquals(
    ((await export500Resp.json()) as { code: string }).code,
    "GOOGLE_EXPORT_FAILED",
  );
  assertEquals(tracker2.uploadedStoragePaths.length, 0);
  assertEquals(callerTracker2.approvedCalls.length, 0);
  assertEquals(tracker2.recordedSyncErrors.length, 1);
});

Deno.test("approve-google-doc: Drive backup failure after Storage upload cleans up Storage PDF, keeps REVIEWED, and returns 502", async () => {
  const harness = createMockFetchHarness({
    driveUploadStatus: 500,
    driveUploadBody: { error: { message: "Drive backend failed" } },
  });
  const adminTracker = createMockAdminClient();
  const callerTracker = createMockCallerTracker();

  const resp = await handleApproveGoogleDocRequest(
    createJsonRequest({ document_id: 42 }),
    {
      getEnv: createMockEnv(),
      fetchFn: harness.fetchFn,
      createAdminClient: () => adminTracker.adminClient,
      createCallerClient: callerTracker.createCallerClient,
    },
  );

  assertEquals(resp.status, 502);
  const body = (await resp.json()) as { code: string; error: string };
  assertEquals(body.code, "GOOGLE_DRIVE_BACKUP_FAILED");
  assert(body.error.includes("Revisado"), "Expected Spanish error preserving Revisado status");
  assertEquals(adminTracker.uploadedStoragePaths.length, 1);
  assertEquals(adminTracker.removedStoragePaths.length, 1);
  assertEquals(
    adminTracker.removedStoragePaths[0],
    "PE-02_Procedimiento_Analítico_v01.pdf",
  );
  assertEquals(callerTracker.approvedCalls.length, 0);
  assertEquals(adminTracker.recordedSyncErrors.length, 1);
  assertEquals(adminTracker.recordedSyncErrors[0].documentId, 42);
});

Deno.test("approve-google-doc: concurrency conflict returns 409 and cleans up uploaded Storage PDF", async () => {
  const harness = createMockFetchHarness();
  const adminTracker = createMockAdminClient();
  const callerTracker = createMockCallerTracker({ updated: false, conflict: true });

  const resp = await handleApproveGoogleDocRequest(
    createJsonRequest({ document_id: 42 }),
    {
      getEnv: createMockEnv(),
      fetchFn: harness.fetchFn,
      createAdminClient: () => adminTracker.adminClient,
      createCallerClient: callerTracker.createCallerClient,
    },
  );

  assertEquals(resp.status, 409);
  const body = (await resp.json()) as { code: string; error: string };
  assertEquals(body.code, "INVALID_DOCUMENT_STATUS");
  assert(
    body.error.includes("cambió mientras se procesaba"),
    "Expected Spanish concurrency conflict error message",
  );
  assertEquals(adminTracker.removedStoragePaths.length, 1);
  assertEquals(
    adminTracker.removedStoragePaths[0],
    "PE-02_Procedimiento_Analítico_v01.pdf",
  );
});

Deno.test("approve-google-doc: caller DB update error cleans up Storage PDF, records sync error, and returns 500", async () => {
  const harness = createMockFetchHarness();
  const adminTracker = createMockAdminClient();
  const callerTracker = createMockCallerTracker({
    updated: false,
    conflict: false,
    error: { message: "RLS update failed", code: "42501" },
  });

  const resp = await handleApproveGoogleDocRequest(
    createJsonRequest({ document_id: 42 }),
    {
      getEnv: createMockEnv(),
      fetchFn: harness.fetchFn,
      createAdminClient: () => adminTracker.adminClient,
      createCallerClient: callerTracker.createCallerClient,
    },
  );

  assertEquals(resp.status, 500);
  const body = (await resp.json()) as { code: string; error: string };
  assertEquals(body.code, "DOCUMENT_APPROVAL_FAILED");
  assert(body.error.includes("Revisado"), "Expected Spanish error preserving Revisado status");
  assertEquals(adminTracker.removedStoragePaths.length, 1);
  assertEquals(
    adminTracker.removedStoragePaths[0],
    "PE-02_Procedimiento_Analítico_v01.pdf",
  );
  assertEquals(adminTracker.recordedSyncErrors.length, 1);
});

Deno.test("approve-google-doc: Storage upload failure records sync error and returns 500 without calling Drive upload", async () => {
  const harness = createMockFetchHarness();
  const adminTracker = createMockAdminClient({
    storageUploadError: "Bucket quota reached",
  });
  const callerTracker = createMockCallerTracker();

  const resp = await handleApproveGoogleDocRequest(
    createJsonRequest({ document_id: 42 }),
    {
      getEnv: createMockEnv(),
      fetchFn: harness.fetchFn,
      createAdminClient: () => adminTracker.adminClient,
      createCallerClient: callerTracker.createCallerClient,
    },
  );

  assertEquals(resp.status, 500);
  assertEquals(((await resp.json()) as { code: string }).code, "STORAGE_UPLOAD_FAILED");
  assertEquals(callerTracker.approvedCalls.length, 0);
  assertEquals(adminTracker.recordedSyncErrors.length, 1);
  assertEquals(
    harness.calls.filter((c) => c.url.includes("/upload/drive/")).length,
    0,
  );
});

Deno.test("approve-google-doc: redacts Google OAuth secrets and access tokens from errors, warnings, and logs", async () => {
  const secretClient = "super-secret-client-value";
  const secretRefresh = "super-secret-refresh-token";
  const secretServiceRole = "mock-service-role-secret-key";
  const secretAccessToken = "ya29.super-secret-access-token";

  const loggedMessages: string[] = [];
  const originalConsoleError = console.error;
  console.error = (...args: unknown[]) => {
    loggedMessages.push(args.map(String).join(" "));
  };

  try {
    // 1. OAuth error path
    const oauthHarness = createMockFetchHarness({
      tokenStatus: 401,
      tokenBody: {
        error: `invalid_grant_${secretClient}_${secretRefresh}`,
      },
    });
    const oauthAdmin = createMockAdminClient();
    const oauthResp = await handleApproveGoogleDocRequest(
      createJsonRequest({ document_id: 42 }),
      {
        getEnv: createMockEnv(),
        fetchFn: oauthHarness.fetchFn,
        createAdminClient: () => oauthAdmin.adminClient,
      },
    );
    assertEquals(oauthResp.status, 502);
    const oauthRespText = await oauthResp.text();
    assert(!oauthRespText.includes(secretClient), "OAuth client secret leaked in response");
    assert(!oauthRespText.includes(secretRefresh), "OAuth refresh token leaked in response");

    // 2. Drive warning leakage check
    const warningHarness = createMockFetchHarness({
      tokenBody: { access_token: secretAccessToken },
      pdfContentRestrictionStatus: 403,
      pdfContentRestrictionError: `Token failed ${secretAccessToken} and ${secretServiceRole}`,
    });
    const warnAdmin = createMockAdminClient();
    const warnCaller = createMockCallerTracker();
    const warnResp = await handleApproveGoogleDocRequest(
      createJsonRequest({ document_id: 42 }),
      {
        getEnv: createMockEnv(),
        fetchFn: warningHarness.fetchFn,
        createAdminClient: () => warnAdmin.adminClient,
        createCallerClient: warnCaller.createCallerClient,
      },
    );
    assertEquals(warnResp.status, 200);
    const warnJson = (await warnResp.json()) as { warnings: string[] };
    const joinedWarnings = warnJson.warnings.join(" ");
    assert(!joinedWarnings.includes(secretAccessToken), "Access token leaked in warnings");
    assert(!joinedWarnings.includes(secretServiceRole), "Service role leaked in warnings");

    const allRecordedAndLogged = [
      ...loggedMessages,
      ...oauthAdmin.recordedSyncErrors.map((e) => e.message),
      ...warnAdmin.recordedSyncErrors.map((e) => e.message),
    ].join("\n");

    for (const secret of [secretClient, secretRefresh, secretServiceRole, secretAccessToken]) {
      assert(
        !allRecordedAndLogged.includes(secret),
        `Secret value leaked into logs/sync_error`,
      );
    }
  } finally {
    console.error = originalConsoleError;
  }
});
