import { Plugin } from "@opencode/plugin/tui"
import { createMemo, createSignal, Show } from "solid-js"

/** Spinner frames. The first frame appears immediately. */
const FRAMES = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"]

/** Spinner frame interval, in milliseconds. */
const TICK_MS = 120

/**
 * The title updates less often than the inline spinner to avoid flicker in terminal tabs.
 */
const TITLE_TICK_MS = 250

/** OpenCode's title when there is no named session. */
const TITLE_FALLBACK = "OpenCode"

/** Match OpenCode's title truncation so adding the spinner does not shift its width. */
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
    // Options are passed through the plugin entry in cli.json.
    const options = context.options ?? {}
    const frames =
      Array.isArray(options.frames) && options.frames.length > 0
        ? (options.frames as unknown[]).map(String)
        : FRAMES
    const seconds = options.seconds !== false
    const notificationOptions =
      options.notifications && typeof options.notifications === "object" ? options.notifications : {}
    const notificationsEnabled = notificationOptions.enabled === true
    const notificationVolume =
      typeof notificationOptions.volume === "number"
        ? Math.max(0, Math.min(1, notificationOptions.volume))
        : 0.5

    const notify = (sessionID: string, outcome: "succeeded" | "failed") => {
      if (!notificationsEnabled) return
      if (outcome === "succeeded" && notificationOptions.onSuccess === false) return
      if (outcome === "failed" && notificationOptions.onFailure === false) return
      if (
        notificationOptions.includeChildSessions !== true &&
        context.data.session.root(sessionID) !== sessionID
      ) {
        return
      }
      const session = context.data.session.get(sessionID)
      const title = session?.title || "OpenCode session"
      void context.attention
        .notify({
          title: outcome === "succeeded" ? "Session completed" : "Session failed",
          message: title,
          notification: { when: "blurred" },
          sound:
            notificationOptions.sound === false
              ? false
              : { name: outcome === "succeeded" ? "done" : "error", volume: notificationVolume, when: "blurred" },
        })
        .catch((error) => console.error("[work-indicator] Notification failed", error))
    }

    const stopSucceeded = context.data.on("session.execution.succeeded", (event) => {
      notify(event.data.sessionID, "succeeded")
    })
    const stopFailed = context.data.on("session.execution.failed", (event) => {
      notify(event.data.sessionID, "failed")
    })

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
          return count === 1 ? "1 session working" : `${count} sessions working`
        }
        return "working"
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
      // Prompt footer: visible while composing.
      context.ui.slot({
        append: "prompt.footer.status",
        render: (input) => <Indicator sessionID={input.sessionID} />,
      }),
      // Home screen: show background work at a glance.
      context.ui.slot({
        append: "home.footer.status",
        render: () => <Indicator />,
      }),
      // Session sidebar: status for that session.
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
          title: "Work indicator: toggle",
          description: "Show or hide the running-session indicator",
          group: "Work indicator",
          palette: true,
          slash: { name: "work-indicator", aliases: ["trabajo"] },
          enabled: () => true,
          run: () => {
            setVisible((value) => !value)
            context.ui.toast.show({
              message: visible() ? "Work indicator enabled" : "Work indicator hidden",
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
      stopSucceeded()
      stopFailed()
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
