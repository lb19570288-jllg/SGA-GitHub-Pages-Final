/* SGA TecNM–ITAO: API HTTPS, Turnstile y adjuntos individuales. */
(function () {
  'use strict';
  const base = new URL('../', document.currentScript.src);
  const API = 'https://sga-formularios-api.lb19570288.workers.dev/api/';
  const MAX_BYTES = 4 * 1024 * 1024;
  const tipos = new Set(['image/jpeg', 'image/png', 'image/webp']);
  const sesiones = new WeakMap();
  let cargaConfig, cargaWidget;
  function estado(el, texto, tipo) {
    if (el) { el.textContent = texto; el.dataset.state = tipo || ''; }
  }
  function sesion(form) {
    if (!sesiones.has(form)) sesiones.set(form, { token: '', ocupado: false });
    return sesiones.get(form);
  }
  async function config() {
    if (!cargaConfig) cargaConfig = (async () => {
      const r = await fetch(new URL('js/api-config.json', base), { cache: 'no-store', credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(10000) });
      if (!r.ok) throw new Error('No se pudo leer la configuración del buzón.');
      const c = await r.json();
      if (c.enabled !== true) throw new Error('El buzón está en preparación. No se ha enviado ningún dato.');
      if (c.api_base !== API || typeof c.turnstile_site_key !== 'string' || !c.turnstile_site_key.trim()) throw new Error('El buzón todavía no está configurado.');
      return c;
    })().catch(e => { cargaConfig = undefined; throw e; });
    return cargaConfig;
  }
  function cargarTurnstile() {
    if (window.turnstile) return Promise.resolve(window.turnstile);
    if (!cargaWidget) cargaWidget = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      const timer = setTimeout(() => { s.remove(); reject(new Error('No se pudo cargar la verificación.')); }, 20000);
      s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
      s.async = true;
      s.onload = () => { clearTimeout(timer); if (window.turnstile) resolve(window.turnstile); else reject(new Error('Verificación no disponible.')); };
      s.onerror = () => { clearTimeout(timer); s.remove(); reject(new Error('No se pudo cargar la verificación.')); };
      document.head.appendChild(s);
    }).catch(e => { cargaWidget = undefined; throw e; });
    return cargaWidget;
  }
  async function preparar(form, el) {
    const s = sesion(form);
    if (s.preparacion) return s.preparacion;
    s.preparacion = (async () => {
      const c = await config();
      const accion = form.querySelector('[name="origen"]').value;
      if (!['contacto', 'participa'].includes(accion)) throw new Error('Formulario no reconocido.');
      const ts = await cargarTurnstile();
      const boton = form.querySelector('[type="submit"]');
      if (!s.contenedor) {
        s.contenedor = document.createElement('div');
        s.contenedor.className = 'sga-turnstile';
        s.contenedor.setAttribute('aria-label', 'Verificación de seguridad');
        boton.before(s.contenedor);
      }
      s.widget = ts.render(s.contenedor, {
        sitekey: c.turnstile_site_key, action: accion, theme: 'auto', language: 'es', size: 'flexible', 'response-field': false,
        callback: token => { s.token = token; },
        'expired-callback': () => { s.token = ''; },
        'timeout-callback': () => { s.token = ''; },
        'error-callback': () => { s.token = ''; }
      });
    })().catch(e => { s.preparacion = undefined; throw e; });
    return s.preparacion;
  }
  function resetWidget(s) {
    s.token = '';
    try { if (s.widget !== undefined) window.turnstile.reset(s.widget); } catch (_) { /* no reenvía formularios */ }
  }
  function datosFormulario(fd, accion) {
    const texto = k => String(fd.get(k) || '').trim();
    const datos = { origen: accion, nombre: texto('nombre'), correo: texto('correo'), acepto_privacidad: fd.get('acepto_privacidad') === '1' };
    if (texto('sitio_web')) throw new Error('Solicitud no válida.');
    if (!datos.acepto_privacidad) throw new Error('Debes aceptar el aviso de privacidad.');
    if (accion === 'participa') {
      datos.tipo_solicitud = [...new Set(fd.getAll('tipo_solicitud[]').map(String))];
      if (!datos.tipo_solicitud.length || datos.tipo_solicitud.length > 16) throw new Error('Selecciona los tipos de solicitud.');
      datos.descripcion = texto('descripcion');
      datos.adjuntos = [];
    } else if (accion === 'contacto') datos.mensaje = texto('mensaje');
    else throw new Error('Formulario no reconocido.');
    const archivos = fd.getAll('imagenes[]').filter(f => f instanceof File && (f.name || f.size));
    if ((accion === 'contacto' && archivos.length) || archivos.length > 25 || archivos.some(f => !tipos.has(f.type) || f.size < 1 || f.size > MAX_BYTES) || archivos.reduce((n,f)=>n+f.size,0) > 25*MAX_BYTES) throw new Error('Revisa los límites y formatos de las fotografías.');
    return { datos, archivos };
  }
  function bloquearCampos(form, s, boton) {
    if (!s.campos) s.campos = Array.from(form.elements).filter(e => e !== boton).map(e => [e, e.disabled]);
    for (const [e] of s.campos) e.disabled = true;
  }
  function desbloquearCampos(s) {
    for (const [e, anterior] of s.campos || []) e.disabled = anterior;
    s.campos = null;
  }
  function folioValido(f, accion) {
    return typeof f === 'string' && new RegExp('^SGA-' + (accion === 'participa' ? 'P' : 'C') + '-[0-9]{4}-[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}$').test(f);
  }
  async function post(ruta, headers, body, tiempo) {
    return fetch(new URL(ruta, API), { method: 'POST', headers, body, credentials: 'omit', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(tiempo) });
  }
  async function subirPendientes(s, el) {
    const p = s.pendiente;
    for (const foto of p.fotos) {
      if (foto.ok || foto.bloqueada) continue;
      if (!p.token || !Number.isFinite(p.vence) || Date.now() >= p.vence) break;
      estado(el, 'Folio ' + p.folio + '. Enviando fotografía ' + foto.pos + ' de ' + p.fotos.length + '…', 'sending');
      try {
        const r = await post('adjuntos/subir', { 'Content-Type': foto.archivo.type, 'X-SGA-Folio': p.folio, 'X-SGA-Posicion': String(foto.pos), 'X-SGA-Token': p.token }, foto.archivo, 90000);
        const d = await r.json();
        foto.ok = [200, 201].includes(r.status) && d.ok === true && d.estado === 'almacenado' && d.id === p.folio + '-' + foto.pos;
        if (!foto.ok && ([400, 403, 409, 413, 415].includes(r.status) || d.pendiente_reconciliacion === true)) foto.bloqueada = true;
        if (!foto.ok && [403, 429, 503].includes(r.status)) break;
      } catch (_) { /* Resultado incierto: nunca crear otro folio ni reintentar automáticamente. */ break; }
    }
    const n = p.fotos.filter(f => f.ok).length;
    if (n !== p.fotos.length) {
      const reintentar = p.token && Date.now() < p.vence && p.fotos.some(f => !f.ok && !f.bloqueada);
      estado(el, 'Solicitud registrada. Folio: ' + p.folio + '. Fotografías confirmadas: ' + n + '/' + p.fotos.length + '. ' + (reintentar ? 'Puedes reintentar las pendientes sin registrar otra solicitud. Si persiste, consulta al responsable.' : 'Quedan fotografías sin confirmar. Conserva el folio y consulta al responsable; no vuelvas a registrar la solicitud.'), 'error');
      return { completo: false, reintentar: Boolean(reintentar) };
    }
    return { completo: true };
  }
  async function enviar(form, el, luego) {
    const s = sesion(form);
    const boton = form.querySelector('[type="submit"]');
    if (s.ocupado || s.incierto || boton.disabled || (!s.pendiente && !form.reportValidity())) return;
    s.ocupado = true;
    boton.disabled = true;
    let mantenerBloqueado = false;
    try {
      if (!s.pendiente) {
        const accion = form.querySelector('[name="origen"]').value;
        const { datos, archivos } = datosFormulario(new FormData(form), accion);
        await preparar(form, el);
        if (!s.token) throw new Error('Completa la verificación de seguridad y vuelve a pulsar Enviar.');
        const token = s.token;
        s.token = '';
        estado(el, 'Registrando solicitud de forma segura…', 'sending');
        bloquearCampos(form, s, boton);
        let r, d;
        try {
          r = await post(accion, { 'Content-Type': 'application/json', 'X-SGA-Turnstile': token }, JSON.stringify(datos), 90000);
          d = await r.json();
        } catch (_) {
          s.incierto = true;
          throw new Error('No se pudo confirmar el registro. Consulta al responsable antes de repetirlo para evitar duplicados.');
        } finally { resetWidget(s); }
        if (!d || typeof d !== 'object' || Array.isArray(d) || r.status >= 500 || (r.ok && (d.ok !== true || !folioValido(d.folio, accion)))) {
          s.incierto = true;
          throw new Error('El registro no pudo confirmarse. Consulta al responsable antes de repetirlo.');
        }
        if (!r.ok || d.ok !== true) throw new Error(typeof d.error === 'string' ? d.error : 'No se pudo registrar la solicitud.');
        const tokenAdjuntos = typeof d.token_adjuntos === 'string' && /^[A-Za-z0-9_-]{43}$/.test(d.token_adjuntos) ? d.token_adjuntos : '';
        s.pendiente = { folio: d.folio, token: tokenAdjuntos, vence: Date.parse(d.vence_adjuntos_en), fotos: archivos.map((archivo,i) => ({ archivo, pos: i+1, ok: false, bloqueada: false })) };
        if (s.contenedor) s.contenedor.hidden = true;
      }
      const p = s.pendiente;
      const r = await subirPendientes(s, el);
      if (!r.completo) {
        boton.textContent = r.reintentar ? 'Reintentar fotografías pendientes' : 'Solicitud registrada; consulta al responsable';
        mantenerBloqueado = !r.reintentar;
        return;
      }
      s.pendiente = null;
      desbloquearCampos(s);
      form.reset();
      if (s.contenedor) s.contenedor.hidden = false;
      boton.textContent = form.querySelector('[name="origen"]').value === 'participa' ? 'Enviar solicitud' : 'Enviar mensaje';
      if (typeof luego === 'function') luego();
      estado(el, 'Solicitud registrada correctamente. Folio: ' + p.folio + (p.fotos.length ? '. Fotografías confirmadas: ' + p.fotos.length + '/' + p.fotos.length : '') + '. Consérvalo para referencia.', 'success');
    } catch (err) {
      if (!s.pendiente && !s.incierto) desbloquearCampos(s);
      estado(el, (err && err.message) || 'No se pudo establecer comunicación.', 'error');
    } finally { s.ocupado = false; boton.disabled = mantenerBloqueado || Boolean(s.incierto); }
  }
  function tienePendientes(form) { return Boolean(sesion(form).pendiente); }
  window.SGAForms = { enviar, estado, preparar, tienePendientes };
}());
