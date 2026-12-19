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

type TabAssignment = { group?: string; color?: string }
type TabGroupsState = {
  groups: Record<string, string>
  tabs: Record<string, TabAssignment>
}

/** Preset colors accepted by OpenTUI's RGBA parser. */
const TAB_COLORS = [
  ["Red", "#e06c75"],
  ["Orange", "#d19a66"],
  ["Yellow", "#e5c07b"],
  ["Green", "#98c379"],
  ["Cyan", "#56b6c2"],
  ["Blue", "#61afef"],
  ["Purple", "#c678dd"],
  ["Pink", "#ff79c6"],
  ["Gray", "#8b949e"],
] as const
const CUSTOM_COLOR = "__custom__"
const NO_COLOR = "__none__"

/** Quita caracteres de control: el título lo escribe el modelo y acaba en una secuencia OSC. */
function plain(text: string): string {
  return text.replace(/[\u0000-\u001f\u007f-\u009f]/g, " ")
}

/** Match OpenCode's title truncation so adding the spinner does not shift its width. */
function shorten(title: string): string {
  const clean = plain(title)
  return clean.length > 40 ? `${clean.slice(0, 37)}…` : clean
}

/**
 * Envuelve el tick de un temporizador que toca internals del renderer: un error no tumba la
 * TUI ni inunda el log cada 250 ms; tras varios fallos seguidos la función se desactiva.
 */
function guarded(name: string, fn: () => void, maxFailures = 5): () => void {
  let failures = 0
  return () => {
    if (failures >= maxFailures) return
    try {
      fn()
      failures = 0
    } catch (error) {
      failures++
      if (failures === maxFailures) console.error(`[work-indicator] ${name} disabled after repeated errors`, error)
    }
  }
}

/** Duración corta: "42s", "3m 07s", "1h 05m". */
function duration(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  if (total < 60) return `${total}s`
  const minutes = Math.floor(total / 60)
  if (minutes < 60) return `${minutes}m ${String(total % 60).padStart(2, "0")}s`
  return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, "0")}m`
}

/** Hace cuánto: "just now", "4m ago", "2h ago". */
function ago(ms: number): string {
  const minutes = Math.floor(ms / 60_000)
  if (minutes < 1) return "just now"
  if (minutes < 60) return `${minutes}m ago`
  return `${Math.floor(minutes / 60)}h ago`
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
      const title = plain(session?.title || "OpenCode session")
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

    // Última ejecución de cada sesión, para la sección Status de la barra lateral.
    // `took` lo pone el memo de `running` al ver que la sesión deja de trabajar; el
    // resultado llega por evento, antes o después, así que cada lado completa su parte.
    type LastRun = { outcome?: "succeeded" | "failed"; finishedAt: number; took?: number }
    const lastRun = new Map<string, LastRun>()
    const finish = (sessionID: string, outcome: "succeeded" | "failed") => {
      // Solo hace falta la última ejecución de las sesiones recientes: el mapa no crece sin límite.
      if (lastRun.size > 500) lastRun.delete(lastRun.keys().next().value!)
      const prev = lastRun.get(sessionID)
      const started = startedAt.get(sessionID)
      lastRun.set(sessionID, {
        outcome,
        finishedAt: Date.now(),
        took: prev?.took ?? (started ? Date.now() - started : undefined),
      })
    }

    const stopSucceeded = context.data.on("session.execution.succeeded", (event) => {
      finish(event.data.sessionID, "succeeded")
      notify(event.data.sessionID, "succeeded")
    })
    const stopFailed = context.data.on("session.execution.failed", (event) => {
      finish(event.data.sessionID, "failed")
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
      for (const [id, started] of startedAt) {
        if (live.has(id)) continue
        const prev = lastRun.get(id)
        // Si el evento ya llegó, solo se completa la duración; si no, queda pendiente de resultado.
        if (!prev || prev.finishedAt < started) lastRun.set(id, { finishedAt: Date.now(), took: Date.now() - started })
        else if (prev.took === undefined) prev.took = Date.now() - started
        startedAt.delete(id)
      }
      for (const item of list) {
        if (!startedAt.has(item.id)) {
          startedAt.set(item.id, Date.now())
          lastRun.delete(item.id)
        }
      }
      return list
    })

    const frame = () => frames[tick() % frames.length]
    /** Reloj reactivo: leer tick() hace que el texto se recalcule en cada fotograma. */
    const now = () => {
      tick()
      return Date.now()
    }

    // --- Grupos y colores de pestañas (experimental) ---
    // OpenCode no expone grupos ni color por pestaña en su API de plugins. Guardamos
    // la asignación por sesión, reordenamos con ui.tabs.move y teñimos el título de
    // cada pestaña recorriendo el árbol del renderer; es frágil ante cambios de la TUI.
    const [tabState, setTabState] = context.storage.store<TabGroupsState>("tab-groups", {
      initial: { groups: {}, tabs: {} },
    })

    const activeSessionID = (): string | undefined => {
      const tabs = context.ui.tabs
      if (tabs.enabled()) {
        const active = tabs.list().find((tab) => tab.active)?.sessionID
        if (active) return active
      }
      const route = context.ui.router.current()
      return route.type === "session" ? context.data.session.root(route.sessionID) : undefined
    }

    const pickColor = async (title: string): Promise<string | undefined> => {
      const picked = await context.ui.dialog.select({
        title,
        options: [
          ...TAB_COLORS.map(([name, value]) => ({ title: name, value })),
          { title: "Custom hex…", value: CUSTOM_COLOR },
          { title: "No color", value: NO_COLOR },
        ],
      })
      if (picked === undefined) return undefined
      if (picked === NO_COLOR) return ""
      if (picked === CUSTOM_COLOR) {
        const input = await context.ui.dialog.prompt({
          title,
          description: "Hex color, for example #e06c75",
          placeholder: "#e06c75",
        })
        if (input === undefined) return undefined
        const value = input.trim()
        if (/^#[0-9a-f]{6}$/i.test(value) || /^#[0-9a-f]{3}$/i.test(value)) return value
        context.ui.toast.show({ title: "Tabs", message: "Use a hex color like #e06c75", variant: "error" })
        return undefined
      }
      return picked
    }

    const reorderGroupedTabs = () => {
      const tabs = context.ui.tabs
      if (!tabs.enabled()) return
      const list = [...tabs.list()]
      if (list.length < 2) return
      const groupNames = Object.keys(tabState.groups)
      const rankOf = (sessionID: string) => {
        const group = tabState.tabs[sessionID]?.group
        if (!group) return groupNames.length + 1
        const index = groupNames.indexOf(group)
        return index === -1 ? groupNames.length : index
      }
      const ordered = list
        .map((tab, index) => ({ id: tab.sessionID, index, rank: rankOf(tab.sessionID) }))
        .sort((a, b) => a.rank - b.rank || a.index - b.index)
      for (const [target, entry] of ordered.entries()) {
        const current = tabs.list().findIndex((tab) => tab.sessionID === entry.id)
        if (current !== -1 && current !== target) tabs.move(entry.id, target)
      }
    }

    const isTitleNode = (node: any): boolean => node && "rename" in node && "backdrop" in node
    const painted = new Map<any, any>()

    const collectTitleNodes = (): any[] => {
      const nodes: any[] = []
      const queue: any[] = [context.renderer.root]
      for (let i = 0; i < queue.length && i < 3000; i++) {
        const children: any[] = queue[i].getChildren?.() ?? []
        if (children.length > 200) continue
        for (const child of children) {
          if (child.isDestroyed) continue
          if (isTitleNode(child)) nodes.push(child)
          else queue.push(child)
        }
      }
      return nodes
    }

    const tabTitleText = (node: any): string => {
      const rename = node._rename
      const full = rename && typeof rename.title === "string" ? rename.title : undefined
      return (full ?? String(node.plainText ?? "")).replace(/…$/, "").trim()
    }

    const paintTabs = () => {
      // Sin colores asignados ni nada pintado que restaurar no hace falta recorrer el árbol.
      if (painted.size === 0 && Object.keys(tabState.tabs).length === 0 && Object.keys(tabState.groups).length === 0) return
      const list = context.ui.tabs.enabled() ? context.ui.tabs.list() : []
      const nodes = collectTitleNodes()
      const live = new Set(nodes)
      for (const [node] of painted) if (!live.has(node) || node.isDestroyed) painted.delete(node)
      const used = new Set<string>()
      for (const node of nodes) {
        const label = tabTitleText(node)
        if (!label) continue
        let tab = list.find((item) => !used.has(item.sessionID) && (item.title ?? "").trim() === label)
        if (!tab) tab = list.find((item) => !used.has(item.sessionID) && (item.title ?? "").trim().startsWith(label))
        if (!tab) {
          tab = list.find(
            (item) => !used.has(item.sessionID) && label.startsWith((item.title ?? "").trim().slice(0, label.length)),
          )
        }
        if (!tab) continue
        used.add(tab.sessionID)
        const assignment = tabState.tabs[tab.sessionID]
        const groupColor = assignment?.group ? tabState.groups[assignment.group] : undefined
        const color = assignment?.color || groupColor || ""
        if (color) {
          if (!painted.has(node)) painted.set(node, node.fg)
          node.fg = color
        } else if (painted.has(node)) {
          node.fg = painted.get(node)
          painted.delete(node)
        }
      }
    }
    const paintTimer = setInterval(guarded("tab colors", paintTabs), TITLE_TICK_MS)
    paintTabs()

    const assignGroup = async () => {
      const sessionID = activeSessionID()
      if (!sessionID) {
        context.ui.toast.show({ title: "Tabs", message: "No active session", variant: "info" })
        return
      }
      const names = Object.keys(tabState.groups)
      const currentGroup = tabState.tabs[sessionID]?.group
      const NEW_GROUP = "__new__"
      const NO_GROUP = "__none__"
      const picked = await context.ui.dialog.select({
        title: "Tab group",
        current: currentGroup ? `g:${currentGroup}` : undefined,
        options: [
          ...names.map((name) => ({
            title: name,
            value: `g:${name}`,
            description: tabState.groups[name] || "no color",
          })),
          { title: "New group…", value: NEW_GROUP },
          { title: "Remove from group", value: NO_GROUP },
        ],
      })
      if (picked === undefined) return
      let group: string | undefined
      if (picked === NO_GROUP) group = undefined
      else if (picked === NEW_GROUP) {
        const name = (
          await context.ui.dialog.prompt({
            title: "New tab group",
            description: "Group name",
            placeholder: "e.g. backend",
          })
        )?.trim()
        if (!name) return
        group = name
        if (!(name in tabState.groups)) {
          const color = await pickColor(`Color for group "${name}"`)
          if (color === undefined) return
          await setTabState((draft) => {
            draft.groups[name] = color
          })
        }
      } else group = picked.slice(2)
      await setTabState((draft) => {
        const current = draft.tabs[sessionID] ?? {}
        if (group) draft.tabs[sessionID] = { ...current, group }
        else {
          delete current.group
          if (current.color) draft.tabs[sessionID] = current
          else delete draft.tabs[sessionID]
        }
      })
      reorderGroupedTabs()
      paintTabs()
    }

    const assignTabColor = async () => {
      const sessionID = activeSessionID()
      if (!sessionID) {
        context.ui.toast.show({ title: "Tabs", message: "No active session", variant: "info" })
        return
      }
      const assignment = tabState.tabs[sessionID]
      const group = assignment?.group
      let target: "tab" | "group" = "tab"
      if (group) {
        const picked = await context.ui.dialog.select({
          title: "Apply color to",
          options: [
            { title: "This tab", value: "tab", description: context.data.session.get(sessionID)?.title },
            { title: `Group "${group}"`, value: "group", description: "Every tab in this group" },
          ],
        })
        if (picked === undefined) return
        target = picked as "tab" | "group"
      }
      const color = await pickColor(target === "group" ? `Color for group "${group}"` : "Tab color")
      if (color === undefined) return
      if (target === "group" && group) {
        await setTabState((draft) => {
          draft.groups[group] = color
        })
      } else {
        await setTabState((draft) => {
          const current = draft.tabs[sessionID] ?? {}
          if (color) draft.tabs[sessionID] = { ...current, color }
          else {
            delete current.color
            if (current.group) draft.tabs[sessionID] = current
            else delete draft.tabs[sessionID]
          }
        })
      }
      paintTabs()
    }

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

    const titleTimer = setInterval(guarded("terminal title", () => {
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
    }), TITLE_TICK_MS)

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

    const closeTimer = hideClose ? setInterval(guarded("close button", hideCloseButtons), TITLE_TICK_MS) : undefined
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
            {elapsed(startedAt.get(session()!.id), now(), seconds)}
          </text>
        </Show>
      )
    }

    /** Sección "Status" de la barra lateral: trabajando, terminada, fallida o en reposo. */
    const SidebarStatus = (props: { sessionID: string }) => {
      const state = createMemo(() => {
        const now = (tick(), Date.now())
        if (running().some((item) => item.id === props.sessionID)) {
          return { text: `${frame()} working${elapsed(startedAt.get(props.sessionID), now, seconds)}`, color: context.theme.text.base }
        }
        const last = lastRun.get(props.sessionID)
        if (last?.outcome === "failed") {
          const took = last.took !== undefined ? ` after ${duration(last.took)}` : ""
          return { text: `✗ failed${took} · ${ago(now - last.finishedAt)}`, color: context.theme.text.feedback.error.base }
        }
        if (last) {
          const took = last.took !== undefined ? ` in ${duration(last.took)}` : ""
          return { text: `✓ done${took} · ${ago(now - last.finishedAt)}`, color: context.theme.text.feedback.success.base }
        }
        return { text: "idle", color: context.theme.text.muted }
      })
      return (
        <Show when={visible()}>
          <box flexDirection="column">
            <text fg={context.theme.text.base}>
              <b>Status</b>
            </text>
            <text fg={state().color}>{state().text}</text>
          </box>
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
      // Session sidebar: a "Status" section with what that session is doing or last did.
      context.ui.slot({
        append: "sidebar.content",
        render: (input) => <SidebarStatus sessionID={input.sessionID} />,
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
        {
          id: "work-indicator.tab-group",
          title: "Tabs: assign group",
          description: "Put the active tab in a group and keep groups together",
          group: "Tabs",
          palette: true,
          slash: { name: "tab-group", aliases: ["grupo"] },
          enabled: () => true,
          run: () => void assignGroup(),
        },
        {
          id: "work-indicator.tab-color",
          title: "Tabs: set color",
          description: "Color the active tab or its group",
          group: "Tabs",
          palette: true,
          slash: { name: "tab-color", aliases: ["color"] },
          enabled: () => true,
          run: () => void assignTabColor(),
        },
      ],
      bindings: ["work-indicator.toggle"],
    }))

    return () => {
      clearInterval(timer)
      clearInterval(titleTimer)
      clearInterval(paintTimer)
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
      for (const [node, original] of painted) cleanup(() => {
        if (!node.isDestroyed) node.fg = original
      })
      painted.clear()
      for (const node of hidden) cleanup(() => {
        if (!node.isDestroyed) node.visible = true
      })
      // Al descargar el plugin, la pestaña se queda como la dejó OpenCode, sin spinner.
      if (touched) cleanup(() => context.renderer.setTerminalTitle(plainTitle()))
      for (const dispose of disposers) cleanup(dispose)
    }
  },
})
