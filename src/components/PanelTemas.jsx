import { useEffect, useRef, useState } from 'react'
import ModalConfirmar from './ModalConfirmar'
import IconoItem from './temas/iconos'
import MenuAcciones from './temas/MenuAcciones'
import ModalEnlace from './temas/ModalEnlace'
import ModalTema from './temas/ModalTema'
import ModalTexto from './temas/ModalTexto'
import {
  activarGestion,
  agregarEnlace,
  confirmarItem,
  crearTema,
  editarTema,
  eliminarItem,
  eliminarTema,
  obtenerCuota,
  obtenerItems,
  obtenerTemas,
  obtenerUrlItem,
  presignItem,
  renombrarItem,
  subirArchivoFirmado,
} from '../services/temas'
import {
  fechaCompleta,
  fechaRelativa,
  formatoCuenta,
  formatoRestante,
  horaReset,
  nombreAutor,
  tamanoLegible,
} from './temas/formatos'

// límite actual del backend (R2_MAX_UPLOAD_MB)
const MAX_SUBIDA_BYTES = 20 * 1024 * 1024

// helpers impuros fuera del componente (regla react-hooks/purity):
// el reloj actual y los ids locales de toasts/subidas
const ahoraMs = () => Date.now()
const nuevoId = () => `${Date.now()}-${Math.random()}`

// mezcla la cuota fresca del backend con el bloqueo local: si no quedan
// subidas se bloquea el botón hasta resetsAt; si venían bloqueos por un
// 429 previo se conserva el mayor
function cuotaConBloqueo(q, prev) {
  const hastaResets = q.resetsAt ? new Date(q.resetsAt).getTime() : 0
  return {
    ...q,
    bloqueadoHasta:
      q.remaining === 0
        ? Math.max(hastaResets, prev?.bloqueadoHasta || 0)
        : prev?.bloqueadoHasta || 0,
  }
}

// panel de temas del muro (archivos y enlaces, estilo Classroom).
// en móvil se abre como bottom-sheet desde un FAB; en desktop queda
// fijo como panel lateral a la derecha. el contenido es el mismo.
function PanelTemas({
  muro,
  usuario,
  esDueno,
  alExpirarSesion,
  alActualizarMuro,
  alCambiarAbierto,
}) {
  const [temas, setTemas] = useState(null)
  const [cargando, setCargando] = useState(true)
  const [error, setError] = useState('')
  // contador para reintentar la carga (como en Publicaciones)
  const [intento, setIntento] = useState(0)
  // cuota de subidas por tema: temaId → { used, limit, remaining,
  // resetsAt, wallFiles, wallBytes, bloqueadoHasta (ms) }
  const [cuotas, setCuotas] = useState({})
  // temas colapsados: temaId → true. por defecto todos expandidos
  const [colapsados, setColapsados] = useState({})
  // visibilidad de la UI de temas: en móvil abre/cierra el bottom-sheet
  // y en desktop el panel lateral (parte abierto en pantallas lg+; al
  // cerrarlo queda el FAB flotante para reabrirlo)
  const [abierto, setAbierto] = useState(() => window.innerWidth >= 1024)
  const [arrastre, setArrastre] = useState(0)
  // { id, mensaje, tipo: 'info'|'ok'|'error' }
  const [toasts, setToasts] = useState([])
  // { id, nombre, progreso, estado: 'subiendo'|'confirmando', cancelar }
  const [subidas, setSubidas] = useState([])
  // { tipo: 'tema'|'item', tema, item?, x, y }
  const [menu, setMenu] = useState(null)
  // { tipo: 'crear-tema'|'renombrar-tema'|'timer-tema'|'enlace'|
  //        'renombrar-item'|'eliminar-tema'|'eliminar-item', tema?, item? }
  const [modal, setModal] = useState(null)
  const [enviando, setEnviando] = useState(false)
  const [errorModal, setErrorModal] = useState('')
  const [enviandoGestion, setEnviandoGestion] = useState(false)
  // reloj para el countdown de la ventana de gestión
  const [ahora, setAhora] = useState(ahoraMs)
  const refArchivo = useRef(null)
  const temaArchivo = useRef(null)
  const inicioArrastre = useRef(null)

  const hastaGestion = muro?.memberEditUntil
    ? new Date(muro.memberEditUntil).getTime()
    : null
  const gestionActiva = !!hastaGestion && hastaGestion > ahora

  // el reloj de 1s cubre el countdown de gestión, los bloqueos de cuota
  // y la "bomba" de cada tema con cierre abierto: corre mientras haya
  // algo que expirar y se limpia solo al llegar a 0
  const hastaCuota = Math.max(
    0,
    ...Object.values(cuotas).map((c) => c?.bloqueadoHasta || 0),
  )
  const hastaTema = Math.max(
    0,
    ...(temas || [])
      .filter((t) => t.closesAt && !t.closed)
      .map((t) => new Date(t.closesAt).getTime()),
  )
  const ticHasta = Math.max(hastaGestion || 0, hastaCuota, hastaTema)
  useEffect(() => {
    if (ticHasta <= ahoraMs()) return
    const id = setInterval(() => {
      setAhora(ahoraMs())
      if (ahoraMs() >= ticHasta) clearInterval(id)
    }, 1000)
    return () => clearInterval(id)
  }, [ticHasta])

  // un solo fetch: los ítems ya vienen anidados en cada tema
  useEffect(() => {
    let activa = true

    async function cargarTemas() {
      try {
        const lista = await obtenerTemas(muro.id)
        if (!activa) return
        setTemas(lista)
        setError('')
        // cuota por tema: informativa, en paralelo, sin bloquear el panel
        lista.forEach(async (tema) => {
          try {
            const q = await obtenerCuota(muro.id, tema.id)
            if (!activa) return
            setCuotas((c) => ({
              ...c,
              [tema.id]: cuotaConBloqueo(q, c[tema.id]),
            }))
          } catch (e) {
            if (e.status === 401) alExpirarSesion?.()
          }
        })
      } catch (e) {
        if (!activa) return
        if (e.status === 401) {
          alExpirarSesion?.()
          return
        }
        setError(e.message)
      } finally {
        if (activa) setCargando(false)
      }
    }

    cargarTemas()

    return () => {
      activa = false
    }
  }, [muro.id, intento, alExpirarSesion])

  function reintentar() {
    setCargando(true)
    setError('')
    setIntento((i) => i + 1)
  }

  // el muro necesita saber si el panel está abierto para reservarle
  // el margen derecho solo cuando se ve (en desktop)
  useEffect(() => {
    alCambiarAbierto?.(abierto)
  }, [abierto, alCambiarAbierto])

  // con el sheet abierto en móvil se bloquea el scroll del fondo;
  // Escape cierra el panel/sheet en cualquier tamaño
  useEffect(() => {
    if (!abierto) return
    const esMovil = window.innerWidth < 1024
    if (esMovil) document.body.style.overflow = 'hidden'
    const alEscape = (e) => {
      if (e.key === 'Escape') setAbierto(false)
    }
    window.addEventListener('keydown', alEscape)
    return () => {
      if (esMovil) document.body.style.overflow = ''
      window.removeEventListener('keydown', alEscape)
    }
  }, [abierto])

  // ---------- toasts ----------

  function avisar(mensaje, tipo = 'info') {
    const id = nuevoId()
    setToasts((t) => [...t, { id, mensaje, tipo }])
    setTimeout(
      () => setToasts((t) => t.filter((x) => x.id !== id)),
      4000,
    )
  }

  function errorToast(e) {
    if (e.status === 401) {
      alExpirarSesion?.()
      return
    }
    avisar(e.message, 'error')
  }

  // ---------- helpers de estado local ----------

  function insertarItem(temaId, item) {
    setTemas((ts) =>
      (ts || []).map((t) =>
        t.id === temaId ? { ...t, items: [item, ...(t.items || [])] } : t,
      ),
    )
  }

  function actualizarItem(temaId, item) {
    setTemas((ts) =>
      (ts || []).map((t) =>
        t.id === temaId
          ? { ...t, items: (t.items || []).map((i) => (i.id === item.id ? item : i)) }
          : t,
      ),
    )
  }

  function quitarItem(temaId, itemId) {
    setTemas((ts) =>
      (ts || []).map((t) =>
        t.id === temaId
          ? { ...t, items: (t.items || []).filter((i) => i.id !== itemId) }
          : t,
      ),
    )
  }

  // refresca la cuota de un tema (tras subir, tras un 429, etc.)
  async function recargarCuota(temaId) {
    try {
      const q = await obtenerCuota(muro.id, temaId)
      setCuotas((c) => ({ ...c, [temaId]: cuotaConBloqueo(q, c[temaId]) }))
    } catch (e) {
      if (e.status === 401) alExpirarSesion?.()
      // la cuota es informativa: un fallo no bloquea el panel
    }
  }

  // recarga solo los ítems de un tema (endpoint paginado, hasta 200)
  async function recargarItems(temaId) {
    try {
      const datos = await obtenerItems(muro.id, temaId, { limite: 200 })
      setTemas((ts) =>
        (ts || []).map((t) =>
          t.id === temaId ? { ...t, items: datos.items || [] } : t,
        ),
      )
    } catch (e) {
      if (e.status === 401) alExpirarSesion?.()
    }
  }

  // 429 de presign/confirm: bloquea el botón hasta resetsAt (o
  // Retry-After como fallback) y avisa según la razón del límite
  function manejar429(temaId, e) {
    const datos = e.datos || {}
    const hasta = datos.resetsAt
      ? new Date(datos.resetsAt).getTime()
      : e.retryAfter
        ? ahoraMs() + Number(e.retryAfter) * 1000
        : 0
    setCuotas((c) => ({
      ...c,
      [temaId]: {
        ...(c[temaId] || {}),
        ...datos,
        remaining: 0,
        bloqueadoHasta: hasta,
      },
    }))
    const reinicio = hasta ? ` — se reinicia a las ${horaReset(hasta)}` : ''
    if (datos.reason === 'wall_limit') {
      avisar(`El muro está lleno — avisa al docente${reinicio}`, 'error')
    } else {
      avisar(`Alcanzaste tu tope de subidas${reinicio}`, 'error')
    }
  }

  function abrirModal(datos) {
    setErrorModal('')
    setModal(datos)
  }

  // ---------- permisos ----------

  // el dueño edita cualquier ítem siempre; un miembro solo los suyos
  // y solo dentro de la ventana de gestión activa
  function puedeEditarItem(item) {
    return (
      esDueno ||
      (gestionActiva && item.author?.id === usuario?.id)
    )
  }

  // ---------- gestión (solo dueño) ----------

  async function alActivarGestion() {
    if (enviandoGestion || gestionActiva) return
    setEnviandoGestion(true)
    try {
      const datos = await activarGestion(muro.id)
      alActualizarMuro?.({ memberEditUntil: datos.memberEditUntil })
      avisar('Gestión activa por 15 minutos', 'ok')
    } catch (e) {
      if (e.status === 409 && e.datos?.memberEditUntil) {
        // ya estaba activa: sincronizar con el memberEditUntil real
        alActualizarMuro?.({ memberEditUntil: e.datos.memberEditUntil })
        avisar('La gestión ya estaba activa')
      } else if (e.status === 401) {
        alExpirarSesion?.()
      } else {
        avisar(e.message, 'error')
      }
    } finally {
      setEnviandoGestion(false)
    }
  }

  // ---------- temas ----------

  async function guardarTema(cambios) {
    if (enviando) return
    setEnviando(true)
    setErrorModal('')
    try {
      if (modal.tipo === 'crear-tema') {
        const tema = await crearTema(muro.id, cambios)
        setTemas((t) => [{ items: [], ...tema }, ...(t || [])])
      } else {
        const actualizado = await editarTema(muro.id, modal.tema.id, cambios)
        setTemas((t) =>
          (t || []).map((x) =>
            x.id === actualizado.id ? { ...x, ...actualizado } : x,
          ),
        )
      }
      setModal(null)
    } catch (e) {
      if (e.status === 401) {
        alExpirarSesion?.()
        return
      }
      setErrorModal(e.message)
    } finally {
      setEnviando(false)
    }
  }

  async function confirmarEliminarTema() {
    if (enviando) return
    setEnviando(true)
    setErrorModal('')
    try {
      await eliminarTema(muro.id, modal.tema.id)
      setTemas((t) => (t || []).filter((x) => x.id !== modal.tema.id))
      setModal(null)
    } catch (e) {
      if (e.status === 401) {
        alExpirarSesion?.()
        return
      }
      setErrorModal(e.message)
    } finally {
      setEnviando(false)
    }
  }

  // ---------- ítems ----------

  async function guardarEnlace({ name, url }) {
    if (enviando) return
    setEnviando(true)
    setErrorModal('')
    try {
      const item = await agregarEnlace(muro.id, modal.tema.id, { name, url })
      insertarItem(modal.tema.id, item)
      setModal(null)
      avisar('Enlace agregado', 'ok')
    } catch (e) {
      if (e.status === 401) {
        alExpirarSesion?.()
        return
      }
      setErrorModal(e.message)
    } finally {
      setEnviando(false)
    }
  }

  async function guardarNombreItem(nombre) {
    if (enviando) return
    setEnviando(true)
    setErrorModal('')
    try {
      const item = await renombrarItem(
        muro.id,
        modal.tema.id,
        modal.item.id,
        nombre,
      )
      actualizarItem(modal.tema.id, item)
      setModal(null)
    } catch (e) {
      if (e.status === 401) {
        alExpirarSesion?.()
        return
      }
      setErrorModal(e.message)
    } finally {
      setEnviando(false)
    }
  }

  async function confirmarEliminarItem() {
    if (enviando) return
    setEnviando(true)
    setErrorModal('')
    try {
      await eliminarItem(muro.id, modal.tema.id, modal.item.id)
      quitarItem(modal.tema.id, modal.item.id)
      setModal(null)
    } catch (e) {
      if (e.status === 401) {
        alExpirarSesion?.()
        return
      }
      setErrorModal(e.message)
    } finally {
      setEnviando(false)
    }
  }

  // ---------- apertura / descarga ----------

  async function abrirItem(tema, item) {
    if (item.type === 'link') {
      window.open(item.url, '_blank', 'noopener,noreferrer')
      return
    }
    // el backend fuerza Content-Disposition: attachment, así que un <a>
    // temporal descarga en la misma pestaña sin abrir una en blanco
    const temaId = item.topic || tema?.id
    try {
      const { url } = await obtenerUrlItem(muro.id, temaId, item.id)
      const a = document.createElement('a')
      a.href = url
      a.download = item.name || ''
      a.rel = 'noopener noreferrer'
      document.body.appendChild(a)
      a.click()
      a.remove()
    } catch (e) {
      errorToast(e)
    }
  }

  // ---------- subida de archivos ----------

  function elegirArchivos(temaId) {
    temaArchivo.current = temaId
    refArchivo.current?.click()
  }

  function alCambiarArchivo(e) {
    const archivos = Array.from(e.target.files || [])
    // permite volver a elegir el mismo archivo después
    e.target.value = ''
    const temaId = temaArchivo.current
    if (!temaId) return
    archivos.forEach((archivo) => subirArchivo(temaId, archivo))
  }

  const actualizarSubida = (id, cambios) =>
    setSubidas((l) => l.map((s) => (s.id === id ? { ...s, ...cambios } : s)))
  const quitarSubida = (id) => setSubidas((l) => l.filter((s) => s.id !== id))

  // flujo obligatorio: presign → PUT directo a R2 → confirm.
  // el archivo nunca pasa por el backend
  async function subirArchivo(temaId, archivo) {
    if (archivo.size > MAX_SUBIDA_BYTES) {
      avisar(`"${archivo.name}" supera el límite de 20 MB`, 'error')
      return
    }
    const contentType = archivo.type || 'application/octet-stream'

    let firmado
    try {
      firmado = await presignItem(muro.id, temaId, {
        filename: archivo.name,
        contentType,
        size: archivo.size,
      })
    } catch (e) {
      if (e.status === 429) manejar429(temaId, e)
      else errorToast(e)
      return
    }

    const id = nuevoId()
    setSubidas((l) => [
      ...l,
      {
        id,
        nombre: archivo.name,
        progreso: 0,
        estado: 'subiendo',
        cancelar: null,
      },
    ])
    const { promesa, cancelar } = subirArchivoFirmado(
      firmado.url,
      archivo,
      contentType,
      (p) => actualizarSubida(id, { progreso: p }),
    )
    actualizarSubida(id, { cancelar })

    try {
      await promesa
      actualizarSubida(id, { estado: 'confirmando', progreso: 1 })
      const item = await confirmarItem(muro.id, temaId, {
        key: firmado.key,
        name: archivo.name,
      })
      insertarItem(temaId, item)
      quitarSubida(id)
      recargarCuota(temaId)
      avisar(`"${archivo.name}" subido`, 'ok')
    } catch (e) {
      quitarSubida(id)
      if (e.cancelada) return
      if (e.status === 409) {
        // la reserva expiró o ya se confirmó: subida inválida, hay que
        // refrescar la lista y pedir reintentar el flujo completo
        avisar('La subida expiró o ya fue confirmada — reintenta', 'error')
        recargarItems(temaId)
        return
      }
      if (e.status === 429) {
        manejar429(temaId, e)
        return
      }
      errorToast(e)
    }
  }

  // ---------- gesto de cierre del sheet ----------

  function alTocarInicio(e) {
    inicioArrastre.current = e.touches[0].clientY
  }

  function alTocarMover(e) {
    if (inicioArrastre.current == null) return
    const delta = e.touches[0].clientY - inicioArrastre.current
    setArrastre(Math.max(0, delta))
  }

  function alTocarFin() {
    if (arrastre > 120) setAbierto(false)
    setArrastre(0)
    inicioArrastre.current = null
  }

  // ---------- menú ⋮ ----------

  function abrirMenu(e, datos) {
    const rect = e.currentTarget.getBoundingClientRect()
    setMenu({ ...datos, x: rect.left, y: rect.bottom + 4 })
  }

  // ---------- piezas de UI compartidas ----------

  const controlGestion = esDueno && (
    gestionActiva ? (
      <span
        className="inline-flex min-h-9 items-center gap-1.5 rounded-full bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-700 ring-1 ring-amber-200"
        role="status"
      >
        <svg
          className="h-3.5 w-3.5"
          fill="none"
          viewBox="0 0 24 24"
          strokeWidth={1.8}
          stroke="currentColor"
          aria-hidden="true"
        >
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            d="M12 6v6h4.5m4.5 0a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z"
          />
        </svg>
        Gestión activa · {formatoCuenta(hastaGestion - ahora)}
      </span>
    ) : (
      <button
        type="button"
        onClick={alActivarGestion}
        disabled={enviandoGestion}
        className="min-h-9 rounded-full border border-neutral-300 px-3 py-1.5 text-xs font-semibold text-neutral-600 transition-colors hover:bg-neutral-100 hover:text-cft-carbon disabled:cursor-not-allowed disabled:opacity-60"
      >
        {enviandoGestion ? 'Activando…' : 'Activar gestión'}
      </button>
    )
  )

  function renderCabecera(mostrarCerrar) {
    return (
      <div className="space-y-2 px-4 pt-3 pb-3">
        <div className="flex items-center gap-2">
          <h2 className="min-w-0 flex-1 truncate text-base font-bold tracking-tight text-cft-carbon">
            Temas
          </h2>
          {esDueno && (
            <button
              type="button"
              onClick={() => abrirModal({ tipo: 'crear-tema' })}
              className="inline-flex min-h-9 items-center gap-1 rounded-full bg-cft-naranja px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-cft-coral"
            >
              <svg
                className="h-3.5 w-3.5"
                fill="none"
                viewBox="0 0 24 24"
                strokeWidth={2.2}
                stroke="currentColor"
                aria-hidden="true"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M12 4.5v15m7.5-7.5h-15"
                />
              </svg>
              Nuevo tema
            </button>
          )}
          {mostrarCerrar && (
            <button
              type="button"
              onClick={() => setAbierto(false)}
              aria-label="Cerrar temas"
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-neutral-400 transition-colors hover:bg-neutral-100 hover:text-cft-carbon"
            >
              <svg
                className="h-5 w-5"
                fill="none"
                viewBox="0 0 24 24"
                strokeWidth={1.8}
                stroke="currentColor"
                aria-hidden="true"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="m6 6 12 12M18 6 6 18"
                />
              </svg>
            </button>
          )}
        </div>
        {controlGestion && (
          <div className="flex items-center gap-2">{controlGestion}</div>
        )}
      </div>
    )
  }

  function iconoPuntos() {
    return (
      <svg
        className="h-5 w-5"
        fill="none"
        viewBox="0 0 24 24"
        strokeWidth={1.8}
        stroke="currentColor"
        aria-hidden="true"
      >
        <path
          strokeLinecap="round"
          strokeLinejoin="round"
          d="M12 6.75a.75.75 0 1 1 0-1.5.75.75 0 0 1 0 1.5Zm0 6a.75.75 0 1 1 0-1.5.75.75 0 0 1 0 1.5Zm0 6a.75.75 0 1 1 0-1.5.75.75 0 0 1 0 1.5Z"
        />
      </svg>
    )
  }

  function filaItem(tema, item) {
    const editable = puedeEditarItem(item)
    return (
      <li key={item.id} className="flex items-center gap-1">
        <button
          type="button"
          onClick={() => abrirItem(tema, item)}
          title={fechaCompleta(item.createdAt)}
          className="flex min-h-11 min-w-0 flex-1 items-center gap-3 rounded-xl px-1.5 py-1.5 text-left transition-colors hover:bg-neutral-50"
        >
          <IconoItem item={item} />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-medium text-cft-carbon">
              {item.name}
            </span>
            <span className="mt-0.5 block truncate text-xs text-neutral-500">
              {nombreAutor(item.author)} · {fechaRelativa(item.createdAt)}
              {item.type === 'file' && item.fileSize != null
                ? ` · ${tamanoLegible(item.fileSize)}`
                : ''}
            </span>
          </span>
        </button>
        {editable && (
          <button
            type="button"
            aria-label={`Opciones de ${item.name}`}
            onClick={(e) => abrirMenu(e, { tipo: 'item', tema, item })}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-neutral-400 transition-colors hover:bg-neutral-100 hover:text-cft-carbon"
          >
            {iconoPuntos()}
          </button>
        )}
      </li>
    )
  }

  function alternarColapso(temaId) {
    setColapsados((c) => ({ ...c, [temaId]: !c[temaId] }))
  }

  function seccionTema(tema) {
    const items = tema.items || []
    const colapsado = !!colapsados[tema.id]
    const cuota = cuotas[tema.id]
    const bloqueoHasta = cuota?.bloqueadoHasta || 0
    // sin llamadas extra: bloqueado mientras el reloj no pase resetsAt,
    // o si la cuota dice 0 restantes sin hora de reinicio conocida
    const subidaBloqueada =
      !!cuota &&
      (bloqueoHasta > 0 ? bloqueoHasta > ahora : cuota.remaining === 0)
    // la "bomba": countdown visual contra closesAt; el flag `closed` del
    // backend manda para permisos, pero al llegar a 0 el tema se muestra
    // cerrado de inmediato (el backend igual rechaza con 423)
    const cierraMs = tema.closesAt ? new Date(tema.closesAt).getTime() : null
    const restante = cierraMs != null ? cierraMs - ahora : null
    const cerrado = tema.closed || (restante != null && restante <= 0)
    const urgente = restante != null && restante > 0 && restante < 3600_000
    const critico = restante != null && restante > 0 && restante < 600_000
    return (
      <section
        key={tema.id}
        className="border-t border-neutral-100 pt-3 pb-1 first:border-t-0 first:pt-0"
      >
        <div className="flex items-center gap-1">
          {/* el título es el botón de colapso: chevron + nombre del tema */}
          <button
            type="button"
            onClick={() => alternarColapso(tema.id)}
            aria-expanded={!colapsado}
            aria-label={`${colapsado ? 'Expandir' : 'Colapsar'} tema ${tema.title}`}
            className="flex min-h-11 min-w-0 flex-1 items-center gap-1.5 rounded-lg px-1 text-left transition-colors hover:bg-neutral-50"
          >
            <svg
              className={`h-4 w-4 shrink-0 text-neutral-400 transition-transform ${
                colapsado ? '' : 'rotate-180'
              }`}
              fill="none"
              viewBox="0 0 24 24"
              strokeWidth={2}
              stroke="currentColor"
              aria-hidden="true"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="m19.5 8.25-7.5 7.5-7.5-7.5"
              />
            </svg>
            <h3 className="min-w-0 flex-1 truncate text-sm font-semibold text-cft-carbon">
              {tema.title}
            </h3>
          </button>
          {cerrado && (
            <span className="shrink-0 rounded-full bg-red-50 px-2 py-0.5 text-[10px] font-semibold text-red-600 ring-1 ring-red-200">
              Cerrado
            </span>
          )}
          {esDueno && (
            <button
              type="button"
              aria-label={`Opciones del tema ${tema.title}`}
              onClick={(e) => abrirMenu(e, { tipo: 'tema', tema })}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-neutral-400 transition-colors hover:bg-neutral-100 hover:text-cft-carbon"
            >
              {iconoPuntos()}
            </button>
          )}
        </div>
        <p className="text-[11px] text-neutral-400">
          {cerrado && tema.closesAt
            ? `Cerró el ${fechaRelativa(tema.closesAt)}`
            : `${items.length} ${items.length === 1 ? 'ítem' : 'ítems'}`}
        </p>
        {/* bomba de tiempo: chip prominente que decrementa en vivo;
            ámbar normal, rojo <1h y pulsando <10min */}
        {!cerrado && restante != null && (
          <p
            role="timer"
            title={`Cierra el ${fechaCompleta(tema.closesAt)}`}
            className={`mt-1 inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-bold ring-1 ${
              urgente
                ? 'bg-red-50 text-red-600 ring-red-200'
                : 'bg-amber-50 text-amber-700 ring-amber-200'
            } ${critico ? 'animate-pulse' : ''}`}
          >
            <span aria-hidden="true">💣</span>
            Cierra en {formatoRestante(restante)}
          </p>
        )}
        {/* el resto del tema (cuota, botones e ítems) se colapsa;
            el conteo y la bomba quedan siempre a la vista */}
        {!colapsado && (
          <>
            {cuota && !cerrado && (
              <p
                className={`mt-0.5 text-[11px] ${
                  subidaBloqueada
                    ? 'font-medium text-amber-600'
                    : 'text-neutral-400'
                }`}
              >
                {subidaBloqueada
                  ? `Subidas agotadas — se reinicia a las ${horaReset(cuota.bloqueadoHasta || cuota.resetsAt)}`
                  : `${cuota.remaining} de ${cuota.limit} subidas disponibles`}
              </p>
            )}

            {!cerrado && (
              <div className="mt-2 flex gap-2">
            {/* el wrapper lleva el tooltip: un botón disabled no dispara title */}
            <span
              className="flex-1"
              title={
                subidaBloqueada
                  ? `Se reinicia a las ${horaReset(cuota.bloqueadoHasta || cuota.resetsAt)}`
                  : undefined
              }
            >
              <button
                type="button"
                onClick={() => elegirArchivos(tema.id)}
                disabled={subidaBloqueada}
                className="inline-flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-cft-naranja/50 bg-cft-durazno/10 px-3 py-2 text-xs font-semibold text-cft-naranja transition-colors hover:bg-cft-durazno/30 disabled:cursor-not-allowed disabled:border-neutral-200 disabled:bg-neutral-50 disabled:text-neutral-400"
              >
              <svg
                className="h-4 w-4"
                fill="none"
                viewBox="0 0 24 24"
                strokeWidth={1.8}
                stroke="currentColor"
                aria-hidden="true"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M3 16.5v2.25A2.25 2.25 0 0 0 5.25 21h13.5A2.25 2.25 0 0 0 21 18.75V16.5m-13.5-9L12 3m0 0 4.5 4.5M12 3v13.5"
                />
              </svg>
              Subir archivo
              </button>
            </span>
            <button
              type="button"
              onClick={() => abrirModal({ tipo: 'enlace', tema })}
              className="inline-flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-xl border border-neutral-200 px-3 py-2 text-xs font-semibold text-neutral-600 transition-colors hover:bg-neutral-50 hover:text-cft-carbon"
            >
              <svg
                className="h-4 w-4"
                fill="none"
                viewBox="0 0 24 24"
                strokeWidth={1.8}
                stroke="currentColor"
                aria-hidden="true"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M13.19 8.688a4.5 4.5 0 0 1 1.242 7.244l-4.5 4.5a4.5 4.5 0 0 1-6.364-6.364l1.757-1.757m13.35-.622 1.757-1.757a4.5 4.5 0 0 0-6.364-6.364l-4.5 4.5a4.5 4.5 0 0 0 1.242 7.244"
                />
              </svg>
              Agregar enlace
            </button>
              </div>
            )}

            <ul className="mt-1">
              {items.map((item) => filaItem(tema, item))}
              {items.length === 0 && (
                <li className="py-3 text-xs text-neutral-400">
                  Sin materiales todavía
                </li>
              )}
            </ul>
          </>
        )}
      </section>
    )
  }

  const contenidoPanel = (
    <div className="px-4 pb-6">
      {cargando && (
        <div className="animate-pulse space-y-5 pt-3" aria-label="Cargando temas">
          {[0, 1, 2].map((i) => (
            <div key={i} className="space-y-3">
              <div className="h-4 w-1/2 rounded bg-neutral-200" />
              <div className="flex items-center gap-3">
                <div className="h-10 w-10 rounded-xl bg-neutral-100" />
                <div className="flex-1 space-y-1.5">
                  <div className="h-3 w-3/4 rounded bg-neutral-100" />
                  <div className="h-2.5 w-1/2 rounded bg-neutral-100" />
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {!cargando && error && (
        <div className="mt-4 rounded-2xl border border-red-200 bg-red-50 p-4 text-center">
          <p className="text-sm font-medium text-red-700">{error}</p>
          <button
            type="button"
            onClick={reintentar}
            className="mt-2.5 min-h-11 rounded-full bg-white px-4 py-2 text-xs font-semibold text-red-600 ring-1 ring-red-200 transition-colors hover:bg-red-50"
          >
            Reintentar
          </button>
        </div>
      )}

      {!cargando && !error && (temas || []).length === 0 && (
        <div className="mt-8 flex flex-col items-center px-4 text-center">
          <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-cft-durazno/20 text-cft-naranja">
            <svg
              className="h-7 w-7"
              fill="none"
              viewBox="0 0 24 24"
              strokeWidth={1.6}
              stroke="currentColor"
              aria-hidden="true"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M2.25 12.75V12A2.25 2.25 0 0 1 4.5 9.75h15A2.25 2.25 0 0 1 21.75 12v.75m-8.69-6.44-2.12-2.12a1.5 1.5 0 0 0-1.061-.44H4.5A2.25 2.25 0 0 0 2.25 6v12a2.25 2.25 0 0 0 2.25 2.25h15A2.25 2.25 0 0 0 21.75 18V9a2.25 2.25 0 0 0-2.25-2.25h-5.379a1.5 1.5 0 0 1-1.06-.44Z"
              />
            </svg>
          </span>
          <p className="mt-3 text-sm font-semibold text-cft-carbon">
            Aún no hay temas
          </p>
          <p className="mt-1 text-xs leading-relaxed text-neutral-500">
            {esDueno
              ? 'Crea el primer tema para organizar los archivos y enlaces del muro.'
              : 'Cuando el dueño del muro cree temas, sus materiales aparecerán aquí.'}
          </p>
        </div>
      )}

      <div className="mt-3 space-y-4">
        {(temas || []).map(seccionTema)}
      </div>
    </div>
  )

  return (
    <>
      {/* FAB flotante: visible cuando la UI de temas está cerrada.
          en móvil abre el bottom-sheet; en desktop reabre el panel */}
      {!abierto && (
        <button
          type="button"
          onClick={() => setAbierto(true)}
          aria-label="Abrir temas del muro"
          className="fixed right-4 bottom-[calc(1rem+env(safe-area-inset-bottom))] z-40 inline-flex min-h-12 items-center gap-2 rounded-full bg-cft-naranja px-5 py-3 text-sm font-semibold text-white shadow-lg shadow-cft-naranja/30 transition-colors hover:bg-cft-coral"
        >
        <svg
          className="h-5 w-5"
          fill="none"
          viewBox="0 0 24 24"
          strokeWidth={1.8}
          stroke="currentColor"
          aria-hidden="true"
        >
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            d="M2.25 12.75V12A2.25 2.25 0 0 1 4.5 9.75h15A2.25 2.25 0 0 1 21.75 12v.75m-8.69-6.44-2.12-2.12a1.5 1.5 0 0 0-1.061-.44H4.5A2.25 2.25 0 0 0 2.25 6v12a2.25 2.25 0 0 0 2.25 2.25h15A2.25 2.25 0 0 0 21.75 18V9a2.25 2.25 0 0 0-2.25-2.25h-5.379a1.5 1.5 0 0 1-1.06-.44Z"
          />
        </svg>
          Temas
        </button>
      )}

      {/* bottom-sheet móvil a 92dvh con handle y cierre por arrastre;
          en desktop (lg+) no existe: ahí manda el panel lateral */}
      {abierto && (
        <div className="fixed inset-0 z-50 lg:hidden" role="presentation">
          <div
            className="absolute inset-0 bg-black/40"
            onClick={() => setAbierto(false)}
          />
          <div
            className="absolute inset-x-0 bottom-0 flex h-[92dvh] flex-col rounded-t-3xl bg-white shadow-2xl"
            style={arrastre ? { transform: `translateY(${arrastre}px)` } : undefined}
            role="dialog"
            aria-modal="true"
            aria-label="Temas del muro"
          >
            <div
              className="shrink-0 touch-none"
              onTouchStart={alTocarInicio}
              onTouchMove={alTocarMover}
              onTouchEnd={alTocarFin}
            >
              <div className="mx-auto mt-2.5 mb-1 h-1.5 w-12 rounded-full bg-neutral-200" />
              {renderCabecera(true)}
            </div>
            <div className="flex-1 overflow-y-auto overscroll-contain pb-[env(safe-area-inset-bottom)]">
              {contenidoPanel}
            </div>
          </div>
        </div>
      )}

      {/* panel lateral fijo en desktop (lg+): tarjeta acoplada a la
          derecha estilo NotebookLM, flotante con margen y redondeada;
          se cierra con la X o Escape y queda el FAB para reabrirlo */}
      {abierto && (
        <aside className="hidden lg:fixed lg:top-20 lg:right-4 lg:bottom-4 lg:z-20 lg:flex lg:w-[360px] lg:flex-col lg:overflow-hidden lg:rounded-3xl lg:border lg:border-neutral-200 lg:bg-white lg:shadow-xl">
          <div className="shrink-0 border-b border-neutral-100 bg-gradient-to-b from-cft-durazno/15 to-white">
            {renderCabecera(true)}
          </div>
          <div className="flex-1 overflow-y-auto overscroll-contain">
            {contenidoPanel}
          </div>
        </aside>
      )}

      {/* input de archivo compartido: el tema destino queda en temaArchivo */}
      <input
        ref={refArchivo}
        type="file"
        multiple
        tabIndex={-1}
        aria-hidden="true"
        className="hidden"
        onChange={alCambiarArchivo}
      />

      {/* subidas en curso con progreso real y cancelación */}
      {subidas.length > 0 && (
        <div className="fixed right-4 bottom-[calc(5rem+env(safe-area-inset-bottom))] z-[75] w-64 max-w-[80vw] space-y-2">
          {subidas.map((s) => (
            <div
              key={s.id}
              className="rounded-xl border border-neutral-200 bg-white p-3 shadow-lg"
            >
              <div className="flex items-center gap-2">
                <p className="min-w-0 flex-1 truncate text-xs font-medium text-cft-carbon">
                  {s.nombre}
                </p>
                {s.estado === 'subiendo' ? (
                  <button
                    type="button"
                    onClick={() => s.cancelar?.()}
                    aria-label={`Cancelar subida de ${s.nombre}`}
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-neutral-400 transition-colors hover:bg-neutral-100 hover:text-red-600"
                  >
                    <svg
                      className="h-4 w-4"
                      fill="none"
                      viewBox="0 0 24 24"
                      strokeWidth={2}
                      stroke="currentColor"
                      aria-hidden="true"
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        d="m6 6 12 12M18 6 6 18"
                      />
                    </svg>
                  </button>
                ) : (
                  <span className="shrink-0 text-[10px] font-semibold text-neutral-400">
                    Confirmando…
                  </span>
                )}
              </div>
              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-neutral-100">
                {s.estado === 'confirmando' ? (
                  <div className="h-full w-1/3 animate-pulse rounded-full bg-cft-naranja" />
                ) : (
                  <div
                    className="h-full rounded-full bg-cft-naranja transition-[width]"
                    style={{ width: `${Math.round(s.progreso * 100)}%` }}
                  />
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* toasts no bloqueantes sobre el safe-area */}
      {toasts.length > 0 && (
        <div className="pointer-events-none fixed inset-x-0 bottom-[calc(1rem+env(safe-area-inset-bottom))] z-[80] flex flex-col items-center gap-2 px-4">
          {toasts.map((t) => (
            <div
              key={t.id}
              role="status"
              className={`pointer-events-auto max-w-full rounded-full px-4 py-2.5 text-center text-sm font-medium shadow-lg ${
                t.tipo === 'error'
                  ? 'bg-red-600 text-white'
                  : t.tipo === 'ok'
                    ? 'bg-emerald-600 text-white'
                    : 'bg-neutral-800 text-white'
              }`}
            >
              {t.mensaje}
            </div>
          ))}
        </div>
      )}

      {/* menús ⋮ */}
      {menu?.tipo === 'tema' && (
        <MenuAcciones
          x={menu.x}
          y={menu.y}
          alCerrar={() => setMenu(null)}
          opciones={[
            {
              etiqueta: 'Renombrar',
              alElegir: () =>
                abrirModal({ tipo: 'renombrar-tema', tema: menu.tema }),
            },
            {
              etiqueta: 'Temporizador',
              alElegir: () =>
                abrirModal({ tipo: 'timer-tema', tema: menu.tema }),
            },
            {
              etiqueta: 'Eliminar tema',
              peligro: true,
              alElegir: () =>
                abrirModal({ tipo: 'eliminar-tema', tema: menu.tema }),
            },
          ]}
        />
      )}
      {menu?.tipo === 'item' && (
        <MenuAcciones
          x={menu.x}
          y={menu.y}
          alCerrar={() => setMenu(null)}
          opciones={[
            {
              etiqueta: 'Renombrar',
              alElegir: () =>
                abrirModal({
                  tipo: 'renombrar-item',
                  tema: menu.tema,
                  item: menu.item,
                }),
            },
            {
              etiqueta: 'Eliminar',
              peligro: true,
              alElegir: () =>
                abrirModal({
                  tipo: 'eliminar-item',
                  tema: menu.tema,
                  item: menu.item,
                }),
            },
          ]}
        />
      )}

      {/* modales */}
      {(modal?.tipo === 'crear-tema' ||
        modal?.tipo === 'renombrar-tema' ||
        modal?.tipo === 'timer-tema') && (
        <ModalTema
          tema={modal.tema ?? null}
          seccion={
            modal.tipo === 'crear-tema'
              ? 'todo'
              : modal.tipo === 'renombrar-tema'
                ? 'titulo'
                : 'timer'
          }
          enviando={enviando}
          error={errorModal}
          alCerrar={() => setModal(null)}
          alGuardar={guardarTema}
        />
      )}
      {modal?.tipo === 'enlace' && (
        <ModalEnlace
          enviando={enviando}
          error={errorModal}
          alCerrar={() => setModal(null)}
          alGuardar={guardarEnlace}
        />
      )}
      {modal?.tipo === 'renombrar-item' && (
        <ModalTexto
          titulo="Renombrar ítem"
          etiqueta="Nombre"
          valorInicial={modal.item.name}
          enviando={enviando}
          error={errorModal}
          alCerrar={() => setModal(null)}
          alGuardar={guardarNombreItem}
        />
      )}
      {modal?.tipo === 'eliminar-tema' && (
        <ModalConfirmar
          titulo="Eliminar tema"
          mensaje={`Se eliminará "${modal.tema.title}" con todos sus archivos y enlaces.`}
          textoConfirmar="Eliminar"
          enviando={enviando}
          error={errorModal}
          alCancelar={() => setModal(null)}
          alConfirmar={confirmarEliminarTema}
        />
      )}
      {modal?.tipo === 'eliminar-item' && (
        <ModalConfirmar
          titulo="Eliminar ítem"
          mensaje={`Se eliminará "${modal.item.name}".`}
          textoConfirmar="Eliminar"
          enviando={enviando}
          error={errorModal}
          alCancelar={() => setModal(null)}
          alConfirmar={confirmarEliminarItem}
        />
      )}
    </>
  )
}

export default PanelTemas
