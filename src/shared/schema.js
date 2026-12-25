// Única lista de configuraciones: de aquí salen los valores por defecto,
// la validación al guardar y los controles de la pantalla.
(function (root) {
  const opt = (...a) => a.map((x) => (Array.isArray(x) ? { v: x[0], t: x[1] } : { v: x, t: String(x) }));
  const tabs = [
    { id: 'ear', name: 'Modo oído' },
    { id: 'mic', name: 'Micrófono' },
    { id: 'sound', name: 'Sonido' },
    { id: 'mp3', name: 'MP3' },
    { id: 'app', name: 'Aplicación' },
    { id: 'update', name: 'Actualizar' },
  ];
  // dsp: true → al cambiarlo hay que rehacer el MP3 de la toma actual.
  const items = [
    { key: 'earMode', tab: null, type: 'toggle', def: true, dsp: true },
    { key: 'earAmount', tab: 'ear', type: 'range', label: 'Intensidad', def: 100, min: 0, max: 150, step: 5, unit: '%', dsp: true },
    { key: 'earBone', tab: 'ear', type: 'range', label: 'Voz por el hueso', help: 'Cuánta voz llega a través del cráneo.', def: 90, min: 0, max: 200, step: 5, unit: '%', dsp: true },
    { key: 'earBoneFreq', tab: 'ear', type: 'range', label: 'Hasta qué tono transmite el hueso', def: 1000, min: 400, max: 2000, step: 50, unit: 'Hz', dsp: true },
    { key: 'earBody', tab: 'ear', type: 'range', label: 'Cuerpo (pecho y mandíbula)', def: 3, min: 0, max: 12, step: 0.5, unit: 'dB', dsp: true },
    { key: 'earTreble', tab: 'ear', type: 'range', label: 'Agudos perdidos al rodear la cabeza', def: 7, min: 0, max: 18, step: 0.5, unit: 'dB', dsp: true },
    { key: 'earTrebleFreq', tab: 'ear', type: 'range', label: 'Dónde empiezan a perderse', def: 2500, min: 1000, max: 6000, step: 100, unit: 'Hz', dsp: true },
    { key: 'earDelay', tab: 'ear', type: 'range', label: 'Retraso boca a oído', def: 0.4, min: 0, max: 1, step: 0.05, unit: 'ms', dsp: true },

    { key: 'deviceId', tab: 'mic', type: 'device', label: 'Micrófono', def: 'default', mic: true },
    { key: 'gain', tab: 'mic', type: 'range', label: 'Ganancia', def: 0, min: -20, max: 30, step: 1, unit: 'dB', dsp: true },
    { key: 'sampleRate', tab: 'mic', type: 'select', label: 'Frecuencia de muestreo', def: 48000, options: opt([32000, '32 kHz'], [44100, '44,1 kHz'], [48000, '48 kHz']), mic: true },
    { key: 'channels', tab: 'mic', type: 'select', label: 'Canales', def: 1, options: opt([1, 'Mono'], [2, 'Estéreo']), mic: true },
    { key: 'noiseSuppression', tab: 'mic', type: 'toggle', label: 'Reducir ruido de fondo', help: 'Apágalo para una voz más natural.', def: false, mic: true },
    { key: 'echoCancellation', tab: 'mic', type: 'toggle', label: 'Cancelar eco', def: false, mic: true },
    { key: 'autoGainControl', tab: 'mic', type: 'toggle', label: 'Volumen automático', def: false, mic: true },
    { key: 'monitor', tab: 'mic', type: 'toggle', label: 'Escucharme mientras grabo', help: 'Usa auriculares; con altavoces se acopla.', def: false, live: true },
    { key: 'monitorVolume', tab: 'mic', type: 'range', label: 'Volumen de escucha', def: 70, min: 0, max: 100, step: 5, unit: '%', live: true },

    { key: 'lowCut', tab: 'sound', type: 'select', label: 'Quitar retumbe grave', def: 60, options: opt([0, 'No'], [60, 'Suave (60 Hz)'], [80, 'Medio (80 Hz)'], [120, 'Fuerte (120 Hz)']), dsp: true },
    { key: 'hum', tab: 'sound', type: 'select', label: 'Quitar zumbido eléctrico', def: 0, options: opt([0, 'No'], [50, '50 Hz (Europa y otros)'], [60, '60 Hz (América y otros)']), dsp: true },
    { key: 'gate', tab: 'sound', type: 'toggle', label: 'Silenciar cuando no hablo', def: false, dsp: true },
    { key: 'gateThreshold', tab: 'sound', type: 'range', label: 'Nivel para silenciar', def: -45, min: -70, max: -20, step: 1, unit: 'dB', dsp: true },
    { key: 'compressor', tab: 'sound', type: 'range', label: 'Igualar volumen (compresor)', def: 0, min: 0, max: 100, step: 5, unit: '%', dsp: true },
    { key: 'eqLow', tab: 'sound', type: 'range', label: 'Graves', def: 0, min: -12, max: 12, step: 0.5, unit: 'dB', dsp: true },
    { key: 'eqMid', tab: 'sound', type: 'range', label: 'Medios', def: 0, min: -12, max: 12, step: 0.5, unit: 'dB', dsp: true },
    { key: 'eqHigh', tab: 'sound', type: 'range', label: 'Agudos', def: 0, min: -12, max: 12, step: 0.5, unit: 'dB', dsp: true },
    { key: 'normalize', tab: 'sound', type: 'toggle', label: 'Subir al volumen máximo (normalizar)', def: true, dsp: true },
    { key: 'normalizeTo', tab: 'sound', type: 'range', label: 'Pico máximo', def: -1, min: -12, max: -0.5, step: 0.5, unit: 'dB', dsp: true },
    { key: 'trim', tab: 'sound', type: 'toggle', label: 'Cortar silencio al inicio y al final', def: false, dsp: true },
    { key: 'fadeIn', tab: 'sound', type: 'range', label: 'Entrada gradual', def: 0, min: 0, max: 3, step: 0.1, unit: 's', dsp: true },
    { key: 'fadeOut', tab: 'sound', type: 'range', label: 'Salida gradual', def: 0, min: 0, max: 3, step: 0.1, unit: 's', dsp: true },

    { key: 'bitrate', tab: 'mp3', type: 'select', label: 'Calidad', def: 192, options: opt([64, '64 kbps (muy ligero)'], [96, '96 kbps'], [128, '128 kbps'], [192, '192 kbps (recomendado)'], [256, '256 kbps'], [320, '320 kbps (máxima)']), dsp: true },
    { key: 'folder', tab: 'mp3', type: 'folder', label: 'Carpeta de grabaciones', def: '' },
    { key: 'autosave', tab: 'mp3', type: 'toggle', label: 'Guardar solo al terminar', def: true },
    { key: 'saveOriginal', tab: 'mp3', type: 'toggle', label: 'Guardar también la versión original', def: false },
    { key: 'nameTemplate', tab: 'mp3', type: 'text', label: 'Nombre del archivo', help: 'Puedes usar {fecha}, {hora} y {modo}.', def: 'Ivoice {fecha} {hora}' },
    { key: 'artist', tab: 'mp3', type: 'text', label: 'Autor (etiqueta del MP3)', def: '', dsp: true },

    { key: 'theme', tab: 'app', type: 'select', label: 'Tema', def: 'system', options: opt(['system', 'Como Windows'], ['light', 'Claro'], ['dark', 'Oscuro']) },
    { key: 'countdown', tab: 'app', type: 'select', label: 'Cuenta atrás antes de grabar', def: 0, options: opt([0, 'No'], [3, '3 segundos'], [5, '5 segundos'], [10, '10 segundos']) },
    { key: 'maxMinutes', tab: 'app', type: 'select', label: 'Parar automáticamente', def: 0, options: opt([0, 'Nunca'], [1, 'Al minuto'], [5, 'A los 5 minutos'], [15, 'A los 15 minutos'], [30, 'A los 30 minutos'], [60, 'A la hora']) },
    { key: 'shortcut', tab: 'app', type: 'select', label: 'Atajo para grabar desde cualquier programa', def: '', options: opt(['', 'Ninguno'], 'F9', 'F10', ['Control+Alt+G', 'Ctrl + Alt + G'], ['Control+Shift+F9', 'Ctrl + Mayús + F9']) },
    { key: 'alwaysOnTop', tab: 'app', type: 'toggle', label: 'Mantener la ventana encima', def: false },

    { key: 'repo', tab: 'update', type: 'text', label: 'Repositorio de GitHub', help: 'Escribe usuario/repositorio o pega el enlace. Usa solo uno en el que confíes: la app instala lo que publique.', def: 'josephpro763/Ivoice' },
    { key: 'autoCheck', tab: 'update', type: 'toggle', label: 'Buscar versiones nuevas automáticamente', def: true },
    { key: 'checkMinutes', tab: 'update', type: 'select', label: 'Cada cuánto buscar', def: 60, options: opt([30, '30 minutos'], [60, '1 hora'], [360, '6 horas'], [1440, '1 día']) },
    { key: 'autoInstall', tab: 'update', type: 'toggle', label: 'Instalar y reiniciar sola', help: 'Nunca interrumpe una grabación.', def: true },
  ];
  const defaults = Object.fromEntries(items.map((i) => [i.key, i.def]));

  function clean(key, v) {
    const it = items.find((i) => i.key === key);
    if (!it) return undefined;
    if (it.type === 'toggle') return typeof v === 'boolean' ? v : it.def;
    if (it.type === 'range') return Number.isFinite(v) ? Math.min(it.max, Math.max(it.min, v)) : it.def;
    if (it.type === 'select') return it.options.some((o) => o.v === v) ? v : it.def;
    return typeof v === 'string' ? v.slice(0, 500) : it.def;
  }
  function parseRepo(text) {
    const m = String(text).trim().match(/^(?:https?:\/\/)?(?:www\.)?(?:github\.com\/)?([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))\/([A-Za-z0-9._-]{1,100}?)(?:\.git)?(?:\/.*)?$/);
    return m ? { owner: m[1], repo: m[2] } : null;
  }

  root.IvoiceSchema = { tabs, items, defaults, clean, parseRepo };
  if (typeof module === 'object' && module.exports) module.exports = root.IvoiceSchema;
})(globalThis);
