// =========================================================================
// 1. CONFIGURACIÓN, SUPABASE AUTH Y CONECTOR OFICIAL
// =========================================================================
const SUPABASE_URL = 'https://fzbvyrwraihpetrzpdgq.supabase.co';
const SUPABASE_KEY = 'sb_publishable_35QlL8aPA-TZ_PBKV15fpw_lt-fQiAm';
const SUPABASE_ANON_KEY = SUPABASE_KEY; // Alias para compatibilidad con el resto del proyecto

const AUTH_STORAGE_KEY = 'ureta_supabase_auth_session';

function supabaseEstaConfigurado() {
    return (
        typeof SUPABASE_URL === 'string' &&
        SUPABASE_URL.startsWith('https://') &&
        typeof SUPABASE_KEY === 'string' &&
        SUPABASE_KEY.length > 20
    );
}

// --- Gestión de sesión JWT de Supabase Auth (Solo para Panel Admin) ---
function guardarSesionAdminSupabase(data) {
    if (!data || !data.access_token) return;
    const sesion = {
        access_token: data.access_token,
        refresh_token: data.refresh_token || '',
        expires_at: Date.now() + ((data.expires_in || 3600) - 60) * 1000,
        user: data.user || null
    };
    sessionStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(sesion));
    sessionStorage.setItem('ureta_admin_logged', 'true');
}

function obtenerSesionAdminSupabase() {
    try {
        const raw = sessionStorage.getItem(AUTH_STORAGE_KEY);
        return raw ? JSON.parse(raw) : null;
    } catch {
        return null;
    }
}

async function refrescarSesionAdminSupabase() {
    const sesion = obtenerSesionAdminSupabase();
    if (!sesion || !sesion.refresh_token) return null;

    try {
        const res = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=refresh_token`, {
            method: 'POST',
            headers: {
                'apikey': SUPABASE_KEY,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({ refresh_token: sesion.refresh_token })
        });
        if (!res.ok) {
            sessionStorage.removeItem(AUTH_STORAGE_KEY);
            sessionStorage.removeItem('ureta_admin_logged');
            return null;
        }
        const nueva = await res.json();
        guardarSesionAdminSupabase(nueva);
        return nueva.access_token;
    } catch {
        return null;
    }
}

async function obtenerTokenBearerSupabase() {
    const sesion = obtenerSesionAdminSupabase();
    if (!sesion || !sesion.access_token) return SUPABASE_KEY;

    // Si el JWT está por vencer, renovarlo automáticamente
    if (sesion.expires_at && Date.now() >= sesion.expires_at) {
        const tokenRenovado = await refrescarSesionAdminSupabase();
        return tokenRenovado || SUPABASE_KEY;
    }
    return sesion.access_token;
}

function tieneSesionAdminActiva() {
    const sesion = obtenerSesionAdminSupabase();
    return Boolean(sesion && sesion.access_token);
}

async function iniciarSesionAdminSupabase(email, password) {
    if (!supabaseEstaConfigurado()) return { ok: false, error: 'Supabase no está configurado.' };
    try {
        const res = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=password`, {
            method: 'POST',
            headers: {
                'apikey': SUPABASE_KEY,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({ email, password })
        });
        const data = await res.json();
        if (!res.ok || !data.access_token) {
            return { ok: false, error: data.error_description || data.msg || 'Credenciales incorrectas.' };
        }
        guardarSesionAdminSupabase(data);
        return { ok: true, user: data.user };
    } catch (err) {
        console.error('Error iniciando sesión en Supabase Auth:', err);
        return { ok: false, error: 'Error de conexión con el servidor de autenticación.' };
    }
}

async function cerrarSesionAdminSupabase() {
    const sesion = obtenerSesionAdminSupabase();
    if (sesion && sesion.access_token) {
        try {
            await fetch(`${SUPABASE_URL}/auth/v1/logout`, {
                method: 'POST',
                headers: {
                    'apikey': SUPABASE_KEY,
                    'Authorization': `Bearer ${sesion.access_token}`
                }
            });
        } catch (err) {
            console.warn('Aviso al cerrar sesión remota:', err);
        }
    }
    sessionStorage.removeItem(AUTH_STORAGE_KEY);
    sessionStorage.removeItem('ureta_admin_logged');
    // Limpiar caché local de tablas confidenciales al salir del panel
    localStorage.removeItem('ureta_contactos_db');
    localStorage.removeItem('ureta_postulaciones_db');
}

// --- A. Consultar cualquier Vista (vw_...) o Tabla de Supabase ---
async function consultarVistaSupabase(nombreVistaOTabla, filtro = '?select=*') {
    if (!supabaseEstaConfigurado()) return null;
    try {
        const token = await obtenerTokenBearerSupabase();
        const res = await fetch(`${SUPABASE_URL}/rest/v1/${nombreVistaOTabla}${filtro}`, {
            method: 'GET',
            headers: {
                'apikey': SUPABASE_KEY,
                'Authorization': `Bearer ${token}`
            }
        });
        return res.ok ? await res.json() : null;
    } catch (err) {
        console.warn(`Aviso al consultar ${nombreVistaOTabla} en Supabase:`, err);
        return null;
    }
}

// --- B. Llamar a Procedimientos Almacenados (sp_...) ---
async function llamarProcedimiento(nombreSp, parametros = {}) {
    if (!supabaseEstaConfigurado()) return null;
    try {
        const token = await obtenerTokenBearerSupabase();
        const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${nombreSp}`, {
            method: 'POST',
            headers: {
                'apikey': SUPABASE_KEY,
                'Authorization': `Bearer ${token}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify(parametros)
        });
        if (!res.ok) return null;
        const texto = await res.text();
        return texto ? JSON.parse(texto) : true;
    } catch (err) {
        console.warn(`Aviso en procedimiento ${nombreSp}:`, err);
        return null;
    }
}

// --- C. Subir archivos (PDF o Imágenes) a Supabase Storage ---
async function subirArchivoStorageSupabase(bucket, archivo) {
    if (!supabaseEstaConfigurado() || !archivo) return null;
    try {
        const token = await obtenerTokenBearerSupabase();
        const nombreLimpio = archivo.name.replace(/[^a-zA-Z0-9._-]/g, '_');
        const nombreUnico = `${Date.now()}_${nombreLimpio}`;
        const urlSubida = `${SUPABASE_URL}/storage/v1/object/${bucket}/${nombreUnico}`;

        const res = await fetch(urlSubida, {
            method: 'POST',
            headers: {
                'apikey': SUPABASE_KEY,
                'Authorization': `Bearer ${token}`,
                'Content-Type': archivo.type || 'application/octet-stream'
            },
            body: archivo
        });

        if (res.ok) {
            return `${SUPABASE_URL}/storage/v1/object/public/${bucket}/${nombreUnico}`;
        }
        return null;
    } catch (err) {
        console.warn('Error subiendo archivo a Supabase Storage:', err);
        return null;
    }
}

// --- D. Subir imagen web desde el Panel Admin (bucket imagenes_web) ---
async function subirImagenWebSupabase(archivo, carpeta = 'general') {
    if (!archivo) return null;
    if (!supabaseEstaConfigurado()) {
        alert('Supabase no está configurado.');
        return null;
    }

    const token = await obtenerTokenBearerSupabase();
    const ext = archivo.name.split('.').pop().toLowerCase() || 'jpg';
    const nombreLimpio = `${carpeta}/${Date.now()}_${Math.random().toString(36).substring(2, 8)}.${ext}`;

    const resp = await fetch(`${SUPABASE_URL}/storage/v1/object/imagenes_web/${nombreLimpio}`, {
        method: 'POST',
        headers: {
            'apikey': SUPABASE_KEY,
            'Authorization': `Bearer ${token}`,
            'Content-Type': archivo.type || 'image/jpeg',
            'x-upsert': 'true'
        },
        body: archivo
    });

    if (!resp.ok) {
        console.error('Error al subir imagen a Supabase:', await resp.text());
        alert('No se pudo subir la imagen. Verifica que pese menos de 5 MB y sea JPG, PNG o WEBP.');
        return null;
    }

    return `${SUPABASE_URL}/storage/v1/object/public/imagenes_web/${nombreLimpio}`;
}

// --- E. Helper genérico REST para CRUD directo ---
async function supabaseRest(tabla, metodo = 'GET', query = '', body = null) {
    if (!supabaseEstaConfigurado()) return null;
    const token = await obtenerTokenBearerSupabase();
    const headers = {
        'apikey': SUPABASE_KEY,
        'Authorization': `Bearer ${token}`,
        'Content-Type': 'application/json',
        'Prefer': 'return=representation'
    };
    const opciones = { method: metodo, headers };
    if (body) opciones.body = JSON.stringify(body);

    const resp = await fetch(`${SUPABASE_URL}/rest/v1/${tabla}${query}`, opciones);
    if (!resp.ok) {
        console.error(`Error REST [${metodo}] ${tabla}:`, await resp.text());
        return null;
    }
    return metodo === 'DELETE' ? true : await resp.json();
}
// =========================================================================
// 2. RESPALDO LOCAL DE LAS 9 ÁREAS LEGALES OFICIALES
// =========================================================================
const AREAS_LEGALES_INICIAL = [
    { id: 1, slug: 'derecho-civil', nombre: 'Derecho Civil', icono: 'fa-solid fa-scale-balanced', imagen: 'https://images.unsplash.com/photo-1450133064473-71024230f91b?auto=format&fit=crop&w=800&q=80', resumen: 'Obligaciones, contratos civiles, responsabilidad civil y patrocinio procesal en litigios complejos.', descripcion: 'Asesoría preventiva y patrocinio judicial integral en materia civil.', servicios: ['Contratos civiles', 'Indemnización por daños', 'Desalojos y obligaciones'], situaciones: ['Incumplimiento contractual', 'Defensa posesoria'], activo: true },
    { id: 2, slug: 'derecho-laboral', nombre: 'Derecho Laboral', icono: 'fa-solid fa-briefcase', imagen: 'https://images.unsplash.com/photo-1521791136064-7986c2920216?auto=format&fit=crop&w=800&q=80', resumen: 'Prevención de contingencias laborales, contratación, auditorías e inspecciones ante SUNAFIL.', descripcion: 'Asesoría estratégica en relaciones individuales y colectivas de trabajo.', servicios: ['Contratación laboral', 'Defensa ante SUNAFIL', 'Procesos laborales'], situaciones: ['Fiscalización laboral', 'Auditoría de planillas'], activo: true },
    { id: 3, slug: 'derecho-familia', nombre: 'Derecho de Familia', icono: 'fa-solid fa-people-roof', imagen: 'https://images.unsplash.com/photo-1511895426328-dc8714191300?auto=format&fit=crop&w=800&q=80', resumen: 'Patrocinio reservado y especializado en divorcios, tenencia, alimentos y sucesiones.', descripcion: 'Acompañamiento técnico y confidencial en conflictos familiares y sucesorios.', servicios: ['Divorcios', 'Alimentos y tenencia', 'Sucesiones intestadas'], situaciones: ['Acuerdos familiares', 'Partición de herencia'], activo: true },
    { id: 4, slug: 'derecho-penal-delitos-especiales', nombre: 'Derecho Penal - Delitos Especiales', icono: 'fa-solid fa-gavel', imagen: 'https://images.unsplash.com/photo-1589829545856-d10d557cf95f?auto=format&fit=crop&w=800&q=80', resumen: 'Defensa técnica especializada en delitos económicos, corrupción de funcionarios, tributarios y ambientales.', descripcion: 'Patrocinio penal de alta complejidad en el ámbito empresarial y función pública.', servicios: ['Delitos contra la administración pública', 'Delitos económicos y tributarios', 'Compliance penal'], situaciones: ['Investigaciones preparatorias complejas', 'Medidas coercitivas'], activo: true },
    { id: 5, slug: 'derecho-penal-delitos-comunes', nombre: 'Derecho Penal - Delitos Comunes', icono: 'fa-solid fa-shield-halved', imagen: 'https://images.unsplash.com/photo-1505664194779-8beaceb93744?auto=format&fit=crop&w=800&q=80', resumen: 'Defensa penal integral y representación de agraviados en delitos contra el patrimonio y la persona.', descripcion: 'Defensa técnica desde diligencias preliminares hasta juicio oral.', servicios: ['Delitos contra el patrimonio', 'Delitos contra la vida y salud', 'Actor civil'], situaciones: ['Citaciones policiales o fiscales', 'Juicio oral'], activo: true },
    { id: 6, slug: 'saneamientos', nombre: 'Saneamientos', icono: 'fa-solid fa-house-chimney', imagen: 'https://images.unsplash.com/photo-1560518883-ce09059eeffa?auto=format&fit=crop&w=800&q=80', resumen: 'Regularización físico-legal de inmuebles, prescripción adquisitiva, independizaciones y trámites SUNARP.', descripcion: 'Seguridad jurídica y titularidad registral de predios urbanos y rurales.', servicios: ['Prescripción adquisitiva', 'Independizaciones y declaratoria de fábrica', 'Levantamiento de observaciones SUNARP'], situaciones: ['Predios sin inscripción completa', 'Superposición de partidas'], activo: true },
    { id: 7, slug: 'arbitraje', nombre: 'Arbitraje', icono: 'fa-solid fa-handshake', imagen: 'https://images.unsplash.com/photo-1454165804606-c3d57bc86b40?auto=format&fit=crop&w=800&q=80', resumen: 'Resolución alternativa de controversias comerciales, civiles y en contrataciones con el Estado.', descripcion: 'Representación técnica en procesos arbitrales institucionales y ad hoc.', servicios: ['Arbitraje en Contrataciones con el Estado', 'Arbitraje comercial y de construcción', 'Ejecución de laudos'], situaciones: ['Controversias de obra', 'Incumplimiento contractual'], activo: true },
    { id: 8, slug: 'derecho-empresarial', nombre: 'Derecho Empresarial', icono: 'fa-solid fa-building-columns', imagen: 'https://images.unsplash.com/photo-1486406146926-c627a92ad1ab?auto=format&fit=crop&w=800&q=80', resumen: 'Asesoría corporativa integral, constitución de sociedades, contratos mercantiles y reestructuración.', descripcion: 'Estructuras societarias sólidas y contratos blindados para empresas.', servicios: ['Constitución y reorganización societaria', 'Gobierno corporativo', 'Contratos mercantiles'], situaciones: ['Expansión comercial', 'Ingreso de socios'], activo: true },
    { id: 9, slug: 'derecho-administrativo', nombre: 'Derecho Administrativo', icono: 'fa-solid fa-landmark', imagen: 'https://images.unsplash.com/photo-1554224155-6726b3ff858f?auto=format&fit=crop&w=800&q=80', resumen: 'Procedimientos administrativos sancionadores, licencias, regulación sectorial y contencioso-administrativo.', descripcion: 'Defensa eficaz frente a municipalidades, ministerios y entidades públicas.', servicios: ['Procedimientos sancionadores (PAS)', 'Recursos administrativos', 'Procesos contencioso-administrativos'], situaciones: ['Multas y clausuras', 'Denegatoria de licencias'], activo: true }
];

function obtenerAreasLegales() {
    const g = localStorage.getItem('ureta_areas_db');
    return g ? JSON.parse(g) : AREAS_LEGALES_INICIAL;
}
function obtenerStaff() {
    return JSON.parse(localStorage.getItem('ureta_staff_db') || '[]');
}
function obtenerBlog() {
    return JSON.parse(localStorage.getItem('ureta_blog_db') || '[]');
}
function obtenerVacantes() {
    return JSON.parse(localStorage.getItem('ureta_vacantes_db') || '[]');
}

// =========================================================================
// 3. SINCRONIZACIÓN PARALELA EN SEGUNDO PLANO CON SUPABASE
// =========================================================================
let promesaSincronizacion = null;

async function sincronizarVistasSupabase() {
    if (!supabaseEstaConfigurado()) return;
    if (promesaSincronizacion) return promesaSincronizacion;

    promesaSincronizacion = (async () => {
        try {
            const [areasDB, staffDB, blogDB, vacDB, portadasDB, testDB, configArr, contactosDB, postDB] = await Promise.all([
                consultarVistaSupabase('vw_areas_legales_activas'),
                consultarVistaSupabase('vw_abogados_completos'),
                consultarVistaSupabase('vw_blog_publicaciones'),
                consultarVistaSupabase('vw_vacantes_con_postulantes'),
                consultarVistaSupabase('vw_portadas_activas', '?select=*&publicado=eq.true&order=orden.asc'),
                consultarVistaSupabase('vw_testimonios_completos', '?select=*&estado=eq.Aprobado'),
                consultarVistaSupabase('configuracion_sitio', '?select=*&limit=1'),
                consultarVistaSupabase('solicitudes_contacto', '?select=*&order=solicitud_id.desc'),
                consultarVistaSupabase('postulaciones', '?select=*&order=postulacion_id.desc')
            ]);

            if (areasDB && areasDB.length > 0) {
                localStorage.setItem('ureta_areas_db', JSON.stringify(areasDB.map(a => ({
                    id: a.area_id, slug: a.slug, nombre: a.nombre, icono: a.icono_clase, imagen: a.imagen_url,
                    resumen: a.resumen_tarjeta, descripcion: a.descripcion_servicio,
                    servicios: Array.isArray(a.servicios_ofrecidos) ? a.servicios_ofrecidos : [],
                    situaciones: Array.isArray(a.situaciones_asesoria) ? a.situaciones_asesoria : [],
                    activo: a.activo
                }))));
            }
            if (staffDB && staffDB.length > 0) {
                localStorage.setItem('ureta_staff_db', JSON.stringify(staffDB.map(s => ({
                    id: s.abogado_id, nombre: s.nombre_completo, cargo: s.cargo,
                    colegiatura: s.numero_colegiatura || 'Registro Oficial', foto: s.foto_url,
                    especialidades: Array.isArray(s.especialidades) ? s.especialidades : [],
                    formacion: s.formacion_academica || '', cursos: s.cursos_especializaciones || 'Especialización continua',
                    biografia: s.biografia || '', correo: s.correo_profesional || 'contacto@estudio-ureta.com', activo: s.activo
                }))));
            }
            if (blogDB && blogDB.length > 0) {
                localStorage.setItem('ureta_blog_db', JSON.stringify(blogDB.map(b => ({
                    id: b.publicacion_id, titulo: b.titulo, subtitulo: b.subtitulo, categoria: b.categoria_nombre,
                    tipo: b.tipo_codigo, autor: b.autor, fecha: b.fecha_publicacion, destacado: b.destacado,
                    estado: b.estado, imagen: b.imagen_url, contenido: b.contenido_html,
                    fuenteNombre: b.fuente_nombre || '', fuenteUrl: b.fuente_url_original || ''
                }))));
            }
            if (vacDB && vacDB.length > 0) {
                localStorage.setItem('ureta_vacantes_db', JSON.stringify(vacDB.map(v => ({
                    id: v.vacante_id, puesto: v.nombre_puesto, area: v.area_nombre, descripcion: v.descripcion,
                    requisitos: Array.isArray(v.requisitos) ? v.requisitos : [], modalidad: v.modalidad,
                    fechaPublicacion: v.fecha_publicacion, fechaLimite: v.fecha_limite, activa: v.activa
                }))));
            }
            if (Array.isArray(contactosDB)) {
                localStorage.setItem('ureta_contactos_db', JSON.stringify(contactosDB.map(c => ({
                    id: c.solicitud_id, nombres: c.nombres_apellidos, correo: c.correo_electronico,
                    telefono: c.telefono, empresa: c.empresa || '', area: c.nombre_area_texto || 'Consulta General',
                    asunto: c.asunto, descripcion: c.descripcion_consulta, estado: c.estado_gestion || 'Nueva',
                    observaciones: c.observaciones_internas || '',
                    fecha: c.fecha_registro ? new Date(c.fecha_registro).toLocaleString('es-PE') : ''
                }))));
            }
            if (Array.isArray(postDB)) {
                localStorage.setItem('ureta_postulaciones_db', JSON.stringify(postDB.map(p => ({
                    id: p.postulacion_id, nombres: p.nombres_apellidos, documento: p.documento_identidad,
                    correo: p.correo, telefono: p.telefono, profesion: p.profesion, puesto: p.puesto_postula,
                    experiencia: p.resumen_experiencia, mensaje: p.mensaje_presentacion || '',
                    nombreArchivoCv: p.nombre_archivo_cv, url_archivo_cv: p.url_archivo_cv,
                    tamanoKb: p.tamano_kb, estado: p.estado_postulacion || 'Recibida',
                    fecha: p.fecha_postulacion ? new Date(p.fecha_postulacion).toLocaleString('es-PE') : ''
                }))));
            }
            if (portadasDB) localStorage.setItem('ureta_portadas_cache', JSON.stringify(portadasDB));
            if (testDB) localStorage.setItem('ureta_testimonios_cache', JSON.stringify(testDB));
            if (configArr && configArr[0]) localStorage.setItem('ureta_config_cache', JSON.stringify(configArr[0]));

            if (typeof window.actualizarLayoutMaestro === 'function') {
                window.actualizarLayoutMaestro();
            }
        } catch (err) {
            console.warn('Aviso de sincronización:', err);
        } finally {
            promesaSincronizacion = null;
        }
    })();

    return promesaSincronizacion;
}