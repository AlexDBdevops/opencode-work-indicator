import { Plugin } from "@opencode/plugin/tui"
import { createMemo, createSignal, Show } from "solid-js"

/** Fotogramas del spinner. El primero se muestra al empezar, sin esperar al primer tick. */
const FRAMES = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"]

/** Cada cuánto avanza el spinner, en milisegundos. */
const TICK_MS = 120

/**
 * El título va más lento que el spinner de dentro: cada repintado es una secuencia OSC
 * que cruza la terminal entera y, a 8 por segundo, Windows Terminal parpadea en la barra
 * de tareas.
 */
const TITLE_TICK_MS = 250

/** Lo que pone OpenCode en el título cuando no hay sesión con nombre. */
const TITLE_FALLBACK = "OpenCode"

/** Mismo recorte que usa OpenCode para que el título no salte de ancho al añadir el spinner. */
function shorten(title: string): string {
  return title.length > 40 ? `${title.slice(0, 37)}…` : title
}

function elapsed(startedAt: number | undefined, now: number, seconds: boolean): string {
  if (!seconds) return ""
  const total = Math.max(0, Math.floor((now - (startedAt ?? now)) / 1000))
  const minutes = Math.floor(total / 60)
  if (minutes === 0) return ` · ${total}s`
  return ` · ${minutes}m ${String(total % 60).padStart(2, "0")}s`
}

export default Plugin.define({
  id: "work-indicator",
  setup(context) {
    // Opciones desde cli.json: { "frames": ["·","✦"], "seconds": false }
    const options = context.options ?? {}
    const frames =
      Array.isArray(options.frames) && options.frames.length > 0
        ? (options.frames as unknown[]).map(String)
        : FRAMES
    const seconds = options.seconds !== false

    const [tick, setTick] = createSignal(0)
    const [visible, setVisible] = createSignal(true)

    // Un solo temporizador para todos los indicadores: barato y sin fugas por componente.
    const timer = setInterval(() => {
      if (visible()) setTick((n) => (n + 1) % 1_000_000)
    }, TICK_MS)

    // Cuándo empezó a trabajar cada sesión, medido en este cliente. `time.busy` no
    // sirve: es un acumulado que puede venir vacío justo mientras la sesión trabaja.
    const startedAt = new Map<string, number>()

    const running = createMemo(() => {
      tick() // dependencia explícita: recalcula en cada fotograma
      const list = context.data.session.list().filter((item) => context.data.session.status(item.id) === "running")
      const live = new Set(list.map((item) => item.id))
      for (const id of startedAt.keys()) if (!live.has(id)) startedAt.delete(id)
      for (const item of list) if (!startedAt.has(item.id)) startedAt.set(item.id, Date.now())
      return list
    })

    const frame = () => frames[tick() % frames.length]

    // --- Título de la terminal: la pestaña de Windows Terminal, WezTerm o quien sea ---
    // OpenCode ya escribe "OC | <sesión>" ahí. Esto le antepone el spinner mientras hay
    // trabajo y devuelve el título limpio al acabar; el resto del tiempo no lo toca, para
    // no pelearse con quien lo gestiona.
    const titleEnabled = options.title !== false

    /** El título tal y como lo pondría OpenCode ahora mismo, sin spinner. */
    const plainTitle = (): string => {
      const tabs = context.ui.tabs
      const current = tabs.enabled() ? (tabs.list().find((tab) => tab.active) ?? tabs.list()[0]) : undefined
      const title = current?.title ?? running()[0]?.title
      return title ? `OC | ${shorten(title)}` : TITLE_FALLBACK
    }

    /** Sesiones trabajando en ESTA ventana: con pestañas, solo las suyas. */
    const busyHere = (): number => {
      const tabs = context.ui.tabs
      return tabs.enabled() ? tabs.list().filter((tab) => tab.busy).length : running().length
    }

    let titleFrame = 0
    let written: string | undefined
    let touched = false

    const writeTitle = (value: string) => {
      if (value === written) return
      written = value
      context.renderer.setTerminalTitle(value)
    }

    const titleTimer = setInterval(() => {
      if (!titleEnabled) return
      const count = visible() ? busyHere() : 0
      if (count === 0) {
        // Solo se limpia si el spinner llegó a escribirse: así no pisamos a nadie.
        if (touched) {
          writeTitle(plainTitle())
          touched = false
        }
        return
      }
      const spinner = frames[titleFrame++ % frames.length]
      writeTitle(`${spinner} ${count > 1 ? `${count}× ` : ""}${plainTitle()}`)
      touched = true
    }, TITLE_TICK_MS)

    // --- Botón de cerrar (✕) de las pestañas ---
    // OpenCode no ofrece ningún ajuste para quitarlo, así que se busca el nodo en el árbol de
    // la TUI y se oculta: un nodo oculto ni se pinta ni recibe clics. No es API pública; si
    // una versión futura cambia la tira, no se encuentra nada y la ✕ vuelve a salir.
    const hideClose = options.closeButton === false
    const hidden = new Set<any>()

    const isCloseButton = (node: any, siblings: any[]): boolean =>
      node.zIndex === 2 &&
      (node.plainText === "" || node.plainText === "✕") &&
      siblings.some((item) => item !== node && "rename" in item && "backdrop" in item)

    const hideCloseButtons = () => {
      for (const node of hidden) if (node.isDestroyed) hidden.delete(node)
      // En anchura y con tope: la tira está cerca de la raíz y el historial puede ser enorme.
      const queue: any[] = [context.renderer.root]
      for (let i = 0; i < queue.length && i < 3000; i++) {
        const children: any[] = queue[i].getChildren?.() ?? []
        if (children.length > 200) continue
        for (const child of children) {
          if (isCloseButton(child, children)) {
            if (child.visible) child.visible = false
            hidden.add(child)
          } else queue.push(child)
        }
      }
    }

    const closeTimer = hideClose ? setInterval(hideCloseButtons, TITLE_TICK_MS) : undefined
    if (hideClose) hideCloseButtons()

    /** Spinner de una sesión (o del conjunto, cuando no se pasa sessionID). */
    const Indicator = (props: { sessionID?: string }) => {
      const session = createMemo(() => {
        const list = running()
        if (props.sessionID) return list.find((item) => item.id === props.sessionID)
        return list.length > 0 ? list[0] : undefined
      })

      const label = createMemo(() => {
        if (!props.sessionID) {
          const count = running().length
          return count === 1 ? "1 sesión trabajando" : `${count} sesiones trabajando`
        }
        return "trabajando"
      })

      return (
        <Show when={visible() && session()}>
          <text fg={context.theme.text.base}>
            {frame()} {label()}
            {elapsed(startedAt.get(session()!.id), Date.now(), seconds)}
          </text>
        </Show>
      )
    }

    const disposers = [
      // Al pie del prompt: el sitio donde miras mientras escribes.
      context.ui.slot({
        append: "prompt.footer.status",
        render: (input) => <Indicator sessionID={input.sessionID} />,
      }),
      // Portada: si hay trabajo en segundo plano, se ve desde la pantalla de inicio.
      context.ui.slot({
        append: "home.footer.status",
        render: () => <Indicator />,
      }),
      // Barra lateral de la sesión: el estado de esa sesión concreta.
      context.ui.slot({
        append: "sidebar.footer",
        render: (input) => <Indicator sessionID={input.sessionID} />,
      }),
    ]

    context.keymap.layer(() => ({
      mode: "global",
      priority: 10,
      commands: [
        {
          id: "work-indicator.toggle",
          title: "Indicador de trabajo: mostrar u ocultar",
          description: "Activa o desactiva el spinner de sesiones en marcha",
          group: "Indicador",
          palette: true,
          slash: { name: "trabajo" },
          enabled: () => true,
          run: () => {
            setVisible((value) => !value)
            context.ui.toast.show({
              message: visible() ? "Indicador de trabajo activado" : "Indicador de trabajo oculto",
              variant: "info",
            })
          },
        },
      ],
      bindings: ["work-indicator.toggle"],
    }))

    return () => {
      clearInterval(timer)
      clearInterval(titleTimer)
      if (closeTimer) clearInterval(closeTimer)
      // OpenCode puede cerrar el renderer antes de invocar el cleanup del plugin.
      // Una excepción aquí abortaría el resto de la limpieza y dejaría recursos vivos.
      const cleanup = (fn: () => void) => {
        try {
          fn()
        } catch {
          // El propietario (renderer/session) ya se ha cerrado; no queda nada que liberar.
        }
      }
      for (const node of hidden) cleanup(() => {
        if (!node.isDestroyed) node.visible = true
      })
      // Al descargar el plugin, la pestaña se queda como la dejó OpenCode, sin spinner.
      if (touched) cleanup(() => context.renderer.setTerminalTitle(plainTitle()))
      for (const dispose of disposers) cleanup(dispose)
    }
  },
})
