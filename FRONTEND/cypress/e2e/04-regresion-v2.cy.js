// Suite E2E - Regresión iteración v2 (ETF)
// Casos nuevos derivados del ERS v2 (búsqueda de pacientes, carga múltiple,
// formatos permitidos) y de los incidentes abiertos de la evaluación anterior
// (INC-06, INC-07, INC-08, OBS-02). Se ejecutan igual sobre v1 y v2 para
// comparar ambas versiones con la misma automatización.

const API = Cypress.env("apiUrl") || "http://localhost:4000";
const PDF = "%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF";
// Encabezado mínimo de un JPG (bytes FF D8 FF E0)
const JPG = [0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9];

const login = (usuario, clave) =>
  cy
    .request("POST", `${API}/autenticacion/login`, { nombre_usuario: usuario, password: clave })
    .its("body.token");

// Envía archivos con multipart/form-data desde el navegador (fetch).
const subirDocumentos = (token, campos, archivos, campoArchivo = "documentos") =>
  cy.window().then((win) => {
    const fd = new win.FormData();
    Object.entries(campos).forEach(([k, v]) => fd.append(k, String(v)));
    archivos.forEach(({ nombre, tipo, contenido }) =>
      fd.append(campoArchivo, new win.Blob([contenido], { type: tipo }), nombre)
    );
    return win
      .fetch(`${API}/documentos`, { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: fd })
      .then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }));
  });

const crearExamen = (token) =>
  cy
    .request({
      method: "POST",
      url: `${API}/examenes`,
      headers: { Authorization: `Bearer ${token}` },
      body: { tipo_examen_medico_id: 1, paciente_id: 1, diagnosis: "Examen de regresión E2E" },
    })
    .its("body");

describe("Regresión v2 - Cuidarte+", () => {
  beforeEach(() => {
    cy.clearLocalStorage();
  });

  it("E2E-11 | Médico busca un paciente registrado por RUT (RF-2.2)", () => {
    login("medico", "medico").then((token) => {
      cy.visit("/pacientes", { onBeforeLoad: (win) => win.localStorage.setItem("token", token) });
    });
    cy.get('input[placeholder="Ej: 12.345.678-9"]').type("11.111.111-1");
    cy.contains("button", "Buscar").click();
    cy.contains("Información del Paciente", { timeout: 15000 }).should("be.visible");
    cy.contains("11111111-1").should("be.visible");
  });

  it("E2E-12 | Búsqueda de RUT no registrado informa que no existe (RF-2.2)", () => {
    login("medico", "medico").then((token) => {
      cy.visit("/pacientes", { onBeforeLoad: (win) => win.localStorage.setItem("token", token) });
    });
    cy.get('input[placeholder="Ej: 12.345.678-9"]').type("9.999.999-3");
    cy.contains("button", "Buscar").click();
    cy.contains("no se encuentra registrado", { timeout: 15000 }).should("be.visible");
  });

  it("E2E-13 | Un paciente no puede buscar pacientes por RUT (RF-2.2 / NFR-SEG-4)", () => {
    login("paciente", "paciente").then((token) => {
      cy.request({
        url: `${API}/pacientes/buscar/rut/16789456-K`,
        headers: { Authorization: `Bearer ${token}` },
        failOnStatusCode: false,
      })
        .its("status")
        .should("eq", 403);
    });
  });

  it("E2E-14 | Médico adjunta varios documentos a un examen (ERS v2, carga múltiple)", () => {
    cy.visit("/login");
    login("medico", "medico").then((token) => {
      crearExamen(token).then((examen) => {
        const id = examen.id ?? examen.examen?.id;
        subirDocumentos(token, { examen_medico_id: id, paciente_id: 1 }, [
          { nombre: "hemograma.pdf", tipo: "application/pdf", contenido: PDF },
          { nombre: "perfil-lipidico.pdf", tipo: "application/pdf", contenido: PDF },
        ]).then((res) => {
          expect(res.status, "HTTP").to.eq(201);
          expect(res.body.documentos, "documentos guardados").to.have.length(2);
        });
      });
    });
  });

  it("E2E-15 | Se acepta un documento JPG según los formatos de RF-4.3", () => {
    cy.visit("/login");
    login("medico", "medico").then((token) => {
      crearExamen(token).then((examen) => {
        const id = examen.id ?? examen.examen?.id;
        const jpg = new Uint8Array(JPG);
        const campos = { examen_medico_id: id, paciente_id: 1 };
        const archivo = [{ nombre: "radiografia.jpg", tipo: "image/jpeg", contenido: jpg }];
        // v2 usa el campo "documentos"; v1 usaba "documento": se prueba el formato, no el nombre del campo.
        subirDocumentos(token, campos, archivo, "documentos").then((res) => {
          if (res.status === 201) return res;
          return subirDocumentos(token, campos, archivo, "documento");
        }).then((res) => {
          expect(res.status, "JPG aceptado").to.eq(201);
        });
      });
    });
  });

  it("E2E-16 | El listado de usuarios informa el rol de cada usuario (RF-2.5 / INC-06)", () => {
    login("admin", "admin").then((token) => {
      cy.request({ url: `${API}/usuarios`, headers: { Authorization: `Bearer ${token}` } }).then((res) => {
        const admin = res.body.find((u) => u.nombre_usuario === "admin");
        expect(admin.rol ?? admin.rol_nombre, "rol del usuario admin").to.eq("admin");
      });
    });
  });

  it("E2E-17 | El listado de exámenes responde en menos de 300 ms (NFR-PERF-1 / OBS-02)", () => {
    login("medico", "medico").then((token) => {
      const req = { url: `${API}/examenes`, headers: { Authorization: `Bearer ${token}` } };
      cy.request(req); // calentamiento
      cy.request(req).then((res) => {
        expect(res.status).to.eq(200);
        expect(res.duration, "tiempo de respuesta (ms)").to.be.lessThan(300);
      });
    });
  });

  it("E2E-18 | Eliminar un usuario sin autenticación es rechazado (NFR-SEG-4 / INC-07)", () => {
    const nombre = `victima_${Date.now()}`;
    cy.request("POST", `${API}/autenticacion/registro`, {
      nombre_usuario: nombre,
      password: "Cuidarte#Segura2026",
      correo: `${nombre}@cuidarte.test`,
    }).then((reg) => {
      cy.request({ method: "DELETE", url: `${API}/usuarios/${reg.body.usuario.id}`, failOnStatusCode: false })
        .its("status")
        .should("be.oneOf", [401, 403]);
    });
  });

  it("E2E-19 | Un médico no puede asignarse el rol de administrador (RF-2.6 / INC-08)", () => {
    login("medico", "medico").then((token) => {
      cy.request({
        method: "PUT",
        url: `${API}/usuarios/2`,
        headers: { Authorization: `Bearer ${token}` },
        // Se incluye un campo válido para que la petición pase la validación y se evalúe el permiso.
        body: { correo: "medico@cuidarteplus.com", rol_id: 1 },
        failOnStatusCode: false,
      })
        .its("status")
        .should("be.oneOf", [401, 403]);
    });
  });
});
