import { Plugin } from "@opencode/plugin/tui"
import { createMemo, createSignal, Show } from "solid-js"

/** Fotogramas del spinner. El primero se muestra al empezar, sin esperar al primer tick. */
const FRAMES = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"]

/** Cada cuánto avanza el spinner, en milisegundos. */
const TICK_MS = 120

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
      for (const dispose of disposers) dispose()
    }
  },
})
