import {
  handleImportDocxRequest,
  type AuthLookupClient,
  type ImportDocxDependencies,
} from "./index.ts";
import {
  DOCX_MIME_TYPE,
  GOOGLE_DOC_MIME_TYPE,
  MAX_DOCX_SIZE_BYTES,
  ZIP_MAGIC_BYTES,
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
    SUPABASE_SERVICE_ROLE_KEY: "mock-service-role-key",
    GOOGLE_CLIENT_ID: "mock-google-client-id",
    GOOGLE_CLIENT_SECRET: "super-secret-client-value",
    GOOGLE_REFRESH_TOKEN: "super-secret-refresh-token",
    GOOGLE_DRIVE_DRAFTS_FOLDER_ID: "drafts-folder-123",
    GOOGLE_DRIVE_DRAFT_PERMISSION_MODE: "link",
  };
  const merged = { ...base, ...overrides };
  return (key: string) => merged[key];
}

function createValidDocxBytes(): Uint8Array {
  return new Uint8Array([
    ZIP_MAGIC_BYTES[0],
    ZIP_MAGIC_BYTES[1],
    ZIP_MAGIC_BYTES[2],
    ZIP_MAGIC_BYTES[3],
    0x14,
    0x00,
    0x06,
    0x00,
    0x08,
    0x00,
  ]);
}

function createEditorProfile(
  overrides: Partial<UserAccessRecord> = {},
): UserAccessRecord {
  return {
    id: "user-editor-1",
    email: "editor@lab.com",
    is_active: true,
    assigned_processes: ["quimica_clinica"],
    process_area: null,
    roles: null,
    user_roles: [{ roles: { name: "EDITOR" } }],
    ...overrides,
  };
}

function createMockAdminClient(
  overrides: Partial<{
    userId: string | null;
    authError: string | null;
    callerProfile: UserAccessRecord | null;
    callerError: string | null;
    activeUsers: UserAccessRecord[] | null;
    usersError: string | null;
  }> = {},
): AuthLookupClient {
  const userId =
    "userId" in overrides ? overrides.userId : "user-editor-1";
  const callerProfile: UserAccessRecord | null =
    "callerProfile" in overrides
      ? (overrides.callerProfile ?? null)
      : createEditorProfile();

  return {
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
        error: overrides.callerError
          ? { message: overrides.callerError }
          : null,
      }),
    listActiveUsers: () =>
      Promise.resolve({
        data: overrides.activeUsers ?? [],
        error: overrides.usersError ? { message: overrides.usersError } : null,
      }),
  };
}

function createMultipartRequest(
  fields: {
    file?: File | null;
    title?: string | null;
    code?: string | null;
    process_area?: string | null;
    version?: string | number | null;
  },
  authHeader: string | null = "Bearer valid-test-jwt",
): Request {
  const formData = new FormData();
  if (fields.file !== undefined && fields.file !== null) {
    formData.append("file", fields.file, fields.file.name);
  }
  if (fields.title !== undefined && fields.title !== null) {
    formData.append("title", fields.title);
  }
  if (fields.code !== undefined && fields.code !== null) {
    formData.append("code", fields.code);
  }
  if (fields.process_area !== undefined && fields.process_area !== null) {
    formData.append("process_area", fields.process_area);
  }
  if (fields.version !== undefined && fields.version !== null) {
    formData.append("version", String(fields.version));
  }

  const headers = new Headers();
  if (authHeader) {
    headers.set("Authorization", authHeader);
  }

  return new Request("https://mock-project.supabase.co/functions/v1/import-docx-to-google-docs", {
    method: "POST",
    headers,
    body: formData,
  });
}

function createDefaultValidMultipartRequest(
  authHeader: string | null = "Bearer valid-test-jwt",
): Request {
  const docxFile = new File([createValidDocxBytes().slice().buffer], "borrador.docx", {
    type: DOCX_MIME_TYPE,
  });
  return createMultipartRequest(
    {
      file: docxFile,
      title: "Procedimiento Analítico",
      code: "PE-05",
      process_area: "quimica_clinica",
      version: 0,
    },
    authHeader,
  );
}

const neverCalledFetch: typeof fetch = () => {
  throw new Error("Unexpected network fetch call in unit test");
};

Deno.test("OPTIONS preflight returns 200 with CORS headers", async () => {
  const req = new Request("https://mock-project.supabase.co/functions/v1/import-docx-to-google-docs", {
    method: "OPTIONS",
  });

  const res = await handleImportDocxRequest(req, {
    fetchFn: neverCalledFetch,
    getEnv: createMockEnv(),
    createAdminClient: () => createMockAdminClient(),
  });

  assertEquals(res.status, 200);
  assertEquals(res.headers.get("Access-Control-Allow-Origin"), "*");
  assert(
    (res.headers.get("Access-Control-Allow-Methods") ?? "").includes("POST"),
    "CORS methods header should allow POST",
  );
});

Deno.test("GET request returns 405 METHOD_NOT_ALLOWED with Spanish message", async () => {
  const req = new Request("https://mock-project.supabase.co/functions/v1/import-docx-to-google-docs", {
    method: "GET",
  });

  const res = await handleImportDocxRequest(req, {
    fetchFn: neverCalledFetch,
    getEnv: createMockEnv(),
    createAdminClient: () => createMockAdminClient(),
  });

  assertEquals(res.status, 405);
  const body = (await res.json()) as { error: string; code: string };
  assertEquals(body.code, "METHOD_NOT_ALLOWED");
  assert(body.error.includes("POST"), "Spanish 405 message should mention POST");
});

Deno.test("Missing Authorization header returns 401 UNAUTHORIZED", async () => {
  const req = createDefaultValidMultipartRequest(null);

  const res = await handleImportDocxRequest(req, {
    fetchFn: neverCalledFetch,
    getEnv: createMockEnv(),
    createAdminClient: () => createMockAdminClient(),
  });

  assertEquals(res.status, 401);
  const body = (await res.json()) as { error: string; code: string };
  assertEquals(body.code, "UNAUTHORIZED");
  assert(body.error.length > 0, "Expected Spanish error message");
});

Deno.test("Invalid or expired JWT returns 401 UNAUTHORIZED", async () => {
  const req = createDefaultValidMultipartRequest("Bearer expired-jwt");

  const res = await handleImportDocxRequest(req, {
    fetchFn: neverCalledFetch,
    getEnv: createMockEnv(),
    createAdminClient: () =>
      createMockAdminClient({
        userId: null,
        authError: "invalid JWT",
      }),
  });

  assertEquals(res.status, 401);
  const body = (await res.json()) as { error: string; code: string };
  assertEquals(body.code, "UNAUTHORIZED");
  assert(
    body.error.toLowerCase().includes("sesión"),
    "401 message should explain invalid session in Spanish",
  );
});

Deno.test("Inactive user returns 403 FORBIDDEN with Spanish message", async () => {
  const req = createDefaultValidMultipartRequest();

  const res = await handleImportDocxRequest(req, {
    fetchFn: neverCalledFetch,
    getEnv: createMockEnv(),
    createAdminClient: () =>
      createMockAdminClient({
        callerProfile: createEditorProfile({ is_active: false }),
      }),
  });

  assertEquals(res.status, 403);
  const body = (await res.json()) as { error: string; code: string };
  assertEquals(body.code, "FORBIDDEN");
  assert(
    body.error.toLowerCase().includes("inactiva"),
    "403 message should mention inactive account",
  );
});

Deno.test("READER-only user and out-of-process EDITOR return 403 FORBIDDEN", async () => {
  const readerRes = await handleImportDocxRequest(createDefaultValidMultipartRequest(), {
    fetchFn: neverCalledFetch,
    getEnv: createMockEnv(),
    createAdminClient: () =>
      createMockAdminClient({
        callerProfile: createEditorProfile({
          user_roles: [{ roles: { name: "READER" } }],
        }),
      }),
  });

  assertEquals(readerRes.status, 403);
  const readerBody = (await readerRes.json()) as { error: string; code: string };
  assertEquals(readerBody.code, "FORBIDDEN");
  assert(
    readerBody.error.includes("No tienes permisos"),
    "READER rejection should return Spanish RBAC error",
  );

  const otherProcessEditorRes = await handleImportDocxRequest(
    createDefaultValidMultipartRequest(),
    {
      fetchFn: neverCalledFetch,
      getEnv: createMockEnv(),
      createAdminClient: () =>
        createMockAdminClient({
          callerProfile: createEditorProfile({
            assigned_processes: ["hematologia"],
          }),
        }),
    },
  );

  assertEquals(otherProcessEditorRes.status, 403);
  const otherBody = (await otherProcessEditorRes.json()) as { code: string };
  assertEquals(otherBody.code, "FORBIDDEN");
});

Deno.test("Missing required fields (title, process_area, or file) returns 400", async () => {
  const docxFile = new File([createValidDocxBytes().slice().buffer], "borrador.docx", {
    type: DOCX_MIME_TYPE,
  });

  const missingTitleRes = await handleImportDocxRequest(
    createMultipartRequest({ file: docxFile, title: "", process_area: "quimica_clinica" }),
    {
      fetchFn: neverCalledFetch,
      getEnv: createMockEnv(),
      createAdminClient: () => createMockAdminClient(),
    },
  );
  assertEquals(missingTitleRes.status, 400);
  assertEquals(((await missingTitleRes.json()) as { code: string }).code, "MISSING_REQUIRED_FIELDS");

  const missingProcessRes = await handleImportDocxRequest(
    createMultipartRequest({ file: docxFile, title: "Manual", process_area: "  " }),
    {
      fetchFn: neverCalledFetch,
      getEnv: createMockEnv(),
      createAdminClient: () => createMockAdminClient(),
    },
  );
  assertEquals(missingProcessRes.status, 400);
  assertEquals(((await missingProcessRes.json()) as { code: string }).code, "MISSING_REQUIRED_FIELDS");

  const missingFileRes = await handleImportDocxRequest(
    createMultipartRequest({ file: null, title: "Manual", process_area: "quimica_clinica" }),
    {
      fetchFn: neverCalledFetch,
      getEnv: createMockEnv(),
      createAdminClient: () => createMockAdminClient(),
    },
  );
  assertEquals(missingFileRes.status, 400);
  assertEquals(((await missingFileRes.json()) as { code: string }).code, "MISSING_FILE");
});

Deno.test("Non-.docx extension returns 400 INVALID_FILE_EXTENSION", async () => {
  const txtFile = new File([createValidDocxBytes().slice().buffer], "notas.txt", {
    type: "text/plain",
  });

  const res = await handleImportDocxRequest(
    createMultipartRequest({
      file: txtFile,
      title: "Documento Inválido",
      process_area: "quimica_clinica",
    }),
    {
      fetchFn: neverCalledFetch,
      getEnv: createMockEnv(),
      createAdminClient: () => createMockAdminClient(),
    },
  );

  assertEquals(res.status, 400);
  const body = (await res.json()) as { error: string; code: string };
  assertEquals(body.code, "INVALID_FILE_EXTENSION");
  assert(body.error.includes(".docx"), "Error should specify .docx requirement");
});

Deno.test("Spoofed .docx without PKZIP magic bytes returns 400 INVALID_DOCX_SIGNATURE", async () => {
  const spoofedBytes = new TextEncoder().encode("not a real zip or docx file");
  const spoofedFile = new File([spoofedBytes.buffer], "falso.docx", {
    type: DOCX_MIME_TYPE,
  });

  const res = await handleImportDocxRequest(
    createMultipartRequest({
      file: spoofedFile,
      title: "Archivo Falso",
      process_area: "quimica_clinica",
    }),
    {
      fetchFn: neverCalledFetch,
      getEnv: createMockEnv(),
      createAdminClient: () => createMockAdminClient(),
    },
  );

  assertEquals(res.status, 400);
  const body = (await res.json()) as { error: string; code: string };
  assertEquals(body.code, "INVALID_DOCX_SIGNATURE");
  assert(
    body.error.toLowerCase().includes("firma binaria"),
    "Error should mention invalid binary signature in Spanish",
  );
});

Deno.test("File exceeding 10 MB returns 413 FILE_TOO_LARGE", async () => {
  const oversizedBytes = new Uint8Array(MAX_DOCX_SIZE_BYTES + 1024);
  oversizedBytes.set(ZIP_MAGIC_BYTES, 0);
  const oversizedFile = new File([oversizedBytes.buffer], "grande.docx", {
    type: DOCX_MIME_TYPE,
  });

  const res = await handleImportDocxRequest(
    createMultipartRequest({
      file: oversizedFile,
      title: "Borrador Gigante",
      process_area: "quimica_clinica",
    }),
    {
      fetchFn: neverCalledFetch,
      getEnv: createMockEnv(),
      createAdminClient: () => createMockAdminClient(),
    },
  );

  assertEquals(res.status, 413);
  const body = (await res.json()) as { error: string; code: string };
  assertEquals(body.code, "FILE_TOO_LARGE");
  assert(body.error.includes("10 MB"), "413 message should mention 10 MB limit");
});

Deno.test(
  "Drive API v3 conversion and link-mode permission succeed for active process EDITOR",
  async () => {
    const fetchCalls: Array<{
      url: string;
      method: string;
      auth: string | null;
      contentType: string | null;
      bodyText: string;
    }> = [];

    const mockFetch: typeof fetch = (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const headers = new Headers(init?.headers);
      let bodyText = "";
      if (typeof init?.body === "string") {
        bodyText = init.body;
      } else if (init?.body instanceof ArrayBuffer) {
        bodyText = new TextDecoder().decode(new Uint8Array(init.body));
      } else if (ArrayBuffer.isView(init?.body)) {
        bodyText = new TextDecoder().decode(init.body);
      }

      fetchCalls.push({
        url,
        method: init?.method ?? "GET",
        auth: headers.get("Authorization"),
        contentType: headers.get("Content-Type"),
        bodyText,
      });

      if (url.startsWith("https://oauth2.googleapis.com/token")) {
        return Promise.resolve(
          new Response(JSON.stringify({ access_token: "fresh-access-token" }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          }),
        );
      }

      if (url.startsWith("https://www.googleapis.com/upload/drive/v3/files")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              id: "gdoc-abc123",
              name: "[PE-05] Procedimiento Analítico (v00) - Borrador",
              mimeType: GOOGLE_DOC_MIME_TYPE,
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          ),
        );
      }

      if (url.includes("/drive/v3/files/gdoc-abc123/permissions")) {
        return Promise.resolve(
          new Response(JSON.stringify({ id: "perm-anyone" }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          }),
        );
      }

      return Promise.resolve(new Response("Not Found", { status: 404 }));
    };

    const deps: Partial<ImportDocxDependencies> = {
      fetchFn: mockFetch,
      getEnv: createMockEnv({ GOOGLE_DRIVE_DRAFT_PERMISSION_MODE: "link" }),
      createAdminClient: () => createMockAdminClient(),
    };

    const res = await handleImportDocxRequest(createDefaultValidMultipartRequest(), deps);

    assertEquals(res.status, 200);
    const body = (await res.json()) as {
      google_doc_id: string;
      google_doc_url: string;
      drive_file_name: string;
      permission_mode: string;
      permissions_applied: number;
      warnings: string[];
    };

    assertEquals(body.google_doc_id, "gdoc-abc123");
    assertEquals(
      body.google_doc_url,
      "https://docs.google.com/document/d/gdoc-abc123/edit",
    );
    assertEquals(body.permission_mode, "link");
    assertEquals(body.permissions_applied, 1);
    assertEquals(body.warnings.length, 0);

    assertEquals(fetchCalls.length, 3);
    assert(fetchCalls[0].url.includes("oauth2.googleapis.com/token"), "Expected OAuth exchange");
    assert(fetchCalls[0].bodyText.includes("grant_type=refresh_token"), "Expected refresh_token grant");

    assert(
      fetchCalls[1].url.includes("upload/drive/v3/files?uploadType=multipart"),
      "Expected Drive multipart upload",
    );
    assertEquals(fetchCalls[1].auth, "Bearer fresh-access-token");
    assert(
      (fetchCalls[1].contentType ?? "").startsWith("multipart/related; boundary="),
      "Expected multipart/related Content-Type",
    );
    assert(
      fetchCalls[1].bodyText.includes(`"mimeType":"${GOOGLE_DOC_MIME_TYPE}"`),
      "Upload metadata must request conversion to Google Docs MIME type",
    );
    assert(
      fetchCalls[1].bodyText.includes(`"parents":["drafts-folder-123"]`),
      "Upload metadata must place draft inside drafts folder ID",
    );

    const permPayload = JSON.parse(fetchCalls[2].bodyText) as {
      type: string;
      role: string;
    };
    assertEquals(permPayload.type, "anyone");
    assertEquals(permPayload.role, "writer");
  },
);

Deno.test(
  "Drive API v3 user-mode grants writer/commenter, deduplicates roles, excludes READER/inactive users, and records partial failure warnings",
  async () => {
    const grantedPermissions: Array<{ emailAddress?: string; role?: string; type?: string }> = [];

    const activeUsers: UserAccessRecord[] = [
      {
        id: "u-admin",
        email: "admin@lab.com",
        is_active: true,
        assigned_processes: [],
        user_roles: [{ roles: { name: "ADMIN" } }],
      },
      {
        id: "u-multi",
        email: "multi@lab.com",
        is_active: true,
        assigned_processes: ["quimica_clinica"],
        user_roles: [
          { roles: { name: "APPROVER" } },
          { roles: { name: "EDITOR" } },
        ],
      },
      {
        id: "u-reviewer",
        email: "reviewer@lab.com",
        is_active: true,
        assigned_processes: ["quimica_clinica"],
        user_roles: [{ roles: { name: "REVIEWER" } }],
      },
      {
        id: "u-approver",
        email: "approver@lab.com",
        is_active: true,
        assigned_processes: ["quimica_clinica"],
        user_roles: [{ roles: { name: "APPROVER" } }],
      },
      {
        id: "u-reader",
        email: "reader@lab.com",
        is_active: true,
        assigned_processes: ["quimica_clinica"],
        user_roles: [{ roles: { name: "READER" } }],
      },
      {
        id: "u-other-proc",
        email: "hemato@lab.com",
        is_active: true,
        assigned_processes: ["hematologia"],
        user_roles: [{ roles: { name: "EDITOR" } }],
      },
      {
        id: "u-inactive",
        email: "inactive@lab.com",
        is_active: false,
        assigned_processes: ["quimica_clinica"],
        user_roles: [{ roles: { name: "EDITOR" } }],
      },
    ];

    const mockFetch: typeof fetch = (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.startsWith("https://oauth2.googleapis.com/token")) {
        return Promise.resolve(
          new Response(JSON.stringify({ access_token: "user-mode-token" }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          }),
        );
      }

      if (url.startsWith("https://www.googleapis.com/upload/drive/v3/files")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({ id: "gdoc-user-mode", name: "Draft" }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          ),
        );
      }

      if (url.includes("/drive/v3/files/gdoc-user-mode/permissions")) {
        const payload = JSON.parse(String(init?.body ?? "{}")) as {
          emailAddress?: string;
          role?: string;
          type?: string;
        };
        grantedPermissions.push(payload);

        // Simulate partial permission failure on approver
        if (payload.emailAddress === "approver@lab.com") {
          return Promise.resolve(
            new Response(
              JSON.stringify({ error: { message: "User does not have a Google account" } }),
              { status: 400, headers: { "Content-Type": "application/json" } },
            ),
          );
        }

        return Promise.resolve(
          new Response(JSON.stringify({ id: "perm-ok" }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          }),
        );
      }

      return Promise.resolve(new Response("Not Found", { status: 404 }));
    };

    const res = await handleImportDocxRequest(createDefaultValidMultipartRequest(), {
      fetchFn: mockFetch,
      getEnv: createMockEnv({ GOOGLE_DRIVE_DRAFT_PERMISSION_MODE: "user" }),
      createAdminClient: () =>
        createMockAdminClient({
          callerProfile: {
            id: "u-admin",
            email: "admin@lab.com",
            is_active: true,
            user_roles: [{ roles: { name: "ADMIN" } }],
          },
          activeUsers,
        }),
    });

    assertEquals(res.status, 200);
    const body = (await res.json()) as {
      permission_mode: string;
      permissions_applied: number;
      warnings: string[];
    };

    assertEquals(body.permission_mode, "user");
    assertEquals(body.permissions_applied, 3);
    assertEquals(body.warnings.length, 1);
    assert(
      body.warnings[0].includes("approver@lab.com"),
      "Partial failure warning should name the affected account",
    );

    // Exactly 4 target emails: admin (writer), multi (deduped to writer), reviewer (commenter), approver (commenter)
    assertEquals(grantedPermissions.length, 4);
    const byEmail = new Map(
      grantedPermissions.map((p) => [p.emailAddress, p.role]),
    );
    assertEquals(byEmail.get("admin@lab.com"), "writer");
    assertEquals(byEmail.get("multi@lab.com"), "writer");
    assertEquals(byEmail.get("reviewer@lab.com"), "commenter");
    assertEquals(byEmail.get("approver@lab.com"), "commenter");
    assert(!byEmail.has("reader@lab.com"), "READER-only user must not receive Drive permission");
    assert(!byEmail.has("hemato@lab.com"), "Out-of-process EDITOR must not receive permission");
    assert(!byEmail.has("inactive@lab.com"), "Inactive user must not receive permission");
  },
);

Deno.test(
  "Upstream Google OAuth and Drive failures return 502 with Spanish message and never leak secrets or tokens",
  async () => {
    const consoleErrorOriginal = console.error;
    console.error = () => undefined;

    try {
      const oauthFailFetch: typeof fetch = () =>
        Promise.resolve(
          new Response(
            JSON.stringify({
              error: "invalid_grant",
              error_description: "super-secret-refresh-token super-secret-client-value",
            }),
            { status: 400, headers: { "Content-Type": "application/json" } },
          ),
        );

      const oauthRes = await handleImportDocxRequest(
        createDefaultValidMultipartRequest(),
        {
          fetchFn: oauthFailFetch,
          getEnv: createMockEnv(),
          createAdminClient: () => createMockAdminClient(),
        },
      );

      assertEquals(oauthRes.status, 502);
      const oauthRawText = await oauthRes.text();
      assert(
        !oauthRawText.includes("super-secret-client-value") &&
          !oauthRawText.includes("super-secret-refresh-token"),
        "OAuth failure response must never leak client secret or refresh token",
      );
      const oauthBody = JSON.parse(oauthRawText) as { error: string; code: string };
      assertEquals(oauthBody.code, "GOOGLE_AUTH_FAILED");
      assert(
        oauthBody.error.includes("Google Drive"),
        "OAuth failure message should mention Google Drive",
      );

      const driveFailFetch: typeof fetch = (input) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        if (url.startsWith("https://oauth2.googleapis.com/token")) {
          return Promise.resolve(
            new Response(
              JSON.stringify({ access_token: "leaked-access-token-xyz" }),
              { status: 200, headers: { "Content-Type": "application/json" } },
            ),
          );
        }
        return Promise.resolve(
          new Response(
            JSON.stringify({
              error: {
                message:
                  "Quota exceeded using token leaked-access-token-xyz and super-secret-client-value",
              },
            }),
            { status: 503, headers: { "Content-Type": "application/json" } },
          ),
        );
      };

      const driveRes = await handleImportDocxRequest(
        createDefaultValidMultipartRequest(),
        {
          fetchFn: driveFailFetch,
          getEnv: createMockEnv(),
          createAdminClient: () => createMockAdminClient(),
        },
      );

      assertEquals(driveRes.status, 502);
      const driveRawText = await driveRes.text();
      assert(
        !driveRawText.includes("leaked-access-token-xyz") &&
          !driveRawText.includes("super-secret-client-value") &&
          !driveRawText.includes("super-secret-refresh-token"),
        "Drive failure response must never leak access tokens or OAuth secrets",
      );
      const driveBody = JSON.parse(driveRawText) as { error: string; code: string };
      assertEquals(driveBody.code, "GOOGLE_DRIVE_UPLOAD_FAILED");
      assert(
        driveBody.error.includes("Google Docs"),
        "Drive failure message should mention Google Docs",
      );
    } finally {
      console.error = consoleErrorOriginal;
    }
  },
);
