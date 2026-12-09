// helpers de formato para el panel de temas

// "128 KB", "3,4 MB" — null/undefined → cadena vacía
export function tamanoLegible(bytes) {
  const n = Number(bytes)
  if (bytes == null || Number.isNaN(n)) return ''
  if (n < 1024) return `${n} B`
  const unidades = ['KB', 'MB', 'GB']
  let valor = n / 1024
  let i = 0
  while (valor >= 1024 && i < unidades.length - 1) {
    valor /= 1024
    i++
  }
  const redondeado =
    valor >= 100 ? String(Math.round(valor)) : valor.toFixed(1)
  return `${redondeado.replace('.', ',')} ${unidades[i]}`
}

function mismaFecha(a, b) {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  )
}

const formatoHora = new Intl.DateTimeFormat('es-CL', {
  hour: '2-digit',
  minute: '2-digit',
})

const formatoDiaMes = new Intl.DateTimeFormat('es-CL', {
  day: 'numeric',
  month: 'short',
})

// fecha relativa corta en español: "hoy 14:32", "ayer 09:15",
// "5 nov 14:32" (mismo año) o "5 nov 2024" (otro año)
export function fechaRelativa(iso) {
  if (!iso) return ''
  const fecha = new Date(iso)
  if (Number.isNaN(fecha.getTime())) return ''

  const ahora = new Date()
  const ayer = new Date(ahora)
  ayer.setDate(ayer.getDate() - 1)

  if (mismaFecha(fecha, ahora)) return `hoy ${formatoHora.format(fecha)}`
  if (mismaFecha(fecha, ayer)) return `ayer ${formatoHora.format(fecha)}`
  if (fecha.getFullYear() === ahora.getFullYear()) {
    return `${formatoDiaMes.format(fecha)} ${formatoHora.format(fecha)}`
  }
  return formatoDiaMesAno.format(fecha)
}

const formatoDiaMesAno = new Intl.DateTimeFormat('es-CL', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
})

// fecha completa para el tooltip: "5 de noviembre de 2026, 14:32"
export function fechaCompleta(iso) {
  if (!iso) return ''
  const fecha = new Date(iso)
  if (Number.isNaN(fecha.getTime())) return ''
  return new Intl.DateTimeFormat('es-CL', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(fecha)
}

// hora de reinicio de cuota/bloqueo: "14:32" si es hoy,
// "9 dic 14:32" si cae otro día. acepta ISO o timestamp
export function horaReset(valor) {
  if (!valor) return ''
  const fecha = new Date(valor)
  if (Number.isNaN(fecha.getTime())) return ''
  const ahora = new Date()
  if (mismaFecha(fecha, ahora)) return formatoHora.format(fecha)
  if (fecha.getFullYear() === ahora.getFullYear()) {
    return `${formatoDiaMes.format(fecha)} ${formatoHora.format(fecha)}`
  }
  return formatoDiaMesAno.format(fecha)
}

// tiempo restante compacto para la "bomba" de un tema con cierre:
// "45s", "14m 32s", "3h 24m", "2d 5h"
export function formatoRestante(ms) {
  const s = Math.max(0, Math.floor(ms / 1000))
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m ${s % 60}s`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h}h ${m % 60}m`
  return `${Math.floor(h / 24)}d ${h % 24}h`
}

// "mm:ss" para el countdown de la ventana de gestión
export function formatoCuenta(ms) {
  const total = Math.max(0, Math.ceil(ms / 1000))
  const m = Math.floor(total / 60)
  const s = total % 60
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

// nombre visible del autor de un ítem
export function nombreAutor(author) {
  if (!author) return ''
  return [author.name, author.lastName].filter(Boolean).join(' ')
}

// convierte una ISO a valor de <input type="datetime-local">
export function aDatetimeLocal(iso) {
  if (!iso) return ''
  const fecha = new Date(iso)
  if (Number.isNaN(fecha.getTime())) return ''
  const pad = (n) => String(n).padStart(2, '0')
  return `${fecha.getFullYear()}-${pad(fecha.getMonth() + 1)}-${pad(
    fecha.getDate(),
  )}T${pad(fecha.getHours())}:${pad(fecha.getMinutes())}`
}
