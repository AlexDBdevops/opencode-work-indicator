# opencode-work-indicator

Spinner de estado para la TUI de [OpenCode](https://opencode.ai): mientras un agente trabaja, ves un indicador
animado con el tiempo transcurrido, sin tener que volver a la sesión para comprobarlo.

```
⠹ trabajando · 1m 24s
```

## Qué hace

- **Pestaña de la terminal**: el spinner se cuela en el título, así que Windows Terminal, WezTerm o
  el emulador que uses te dicen qué pestaña está trabajando sin entrar en ella.

  ```
  ⠹ OC | Migrar el despliegue a Cloudflare
  ```

- **Pie del prompt** (`prompt.footer.status`): spinner de la sesión activa mientras está en marcha.
- **Portada** (`home.footer.status`): cuántas sesiones están trabajando ahora mismo.
- **Barra lateral** (`sidebar.footer`): estado de esa sesión concreta.
- Comando `/trabajo` (y entrada en la paleta) para ocultarlo o mostrarlo.
- Se detiene solo cuando no hay nada en marcha: no deja temporizadores girando.

## Instalación

### Como plugin local (sin publicar)

```bash
git clone https://github.com/AlexDBdevops/opencode-work-indicator.git ~/.config/opencode/plugins/work-indicator
```

Y añádelo a `~/.config/opencode/cli.json`:

```json
{
  "plugins": ["./plugins/work-indicator"]
}
```

OpenCode recarga la configuración en caliente: no hace falta reiniciar.

### Desde npm

```bash
npm install -g opencode-work-indicator
```

```json
{
  "plugins": ["opencode-work-indicator"]
}
```

## Configuración

Las opciones van en la entrada de `plugins`:

```json
{
  "plugins": [
    {
      "package": "opencode-work-indicator",
      "options": {
        "frames": ["·", "✢", "✳", "✶", "✻", "✽"],
        "seconds": true
      }
    }
  ]
}
```

| Opción    | Tipo       | Por defecto            | Descripción                                            |
| --------- | ---------- | ---------------------- | ------------------------------------------------------ |
| `frames`  | `string[]` | `⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏` | Fotogramas de la animación, en orden.                  |
| `seconds` | `boolean`  | `true`                 | Muestra el tiempo transcurrido desde que empezó el turno. |
| `title`   | `boolean`  | `true`                 | Pone el spinner también en el título de la terminal.    |
| `closeButton` | `boolean` | `true` | `false` hides the ✕ on session tabs, so a stray click cannot close them. Middle click and `<leader>w` still close. |

Si varias sesiones de la misma ventana trabajan a la vez, el título lo dice: `⠹ 3× OC | …`.
Cuando no hay nada en marcha el plugin deja de escribir el título y lo devuelve tal como lo pone
OpenCode, así que no se pelea con nadie por él.

## Indicadores en las pestañas

La TUI ya sabe pintar el estado de cada sesión en la tira de pestañas. Para que salga el icono (y no el número):

```json
{
  "tabs": {
    "mode": "on",
    "layout": "horizontal",
    "indicators": "status"
  }
}
```

Este plugin complementa eso: la pestaña te dice *cuál* trabaja y el pie te dice *cuánto lleva*.

## Compatibilidad

- OpenCode 2.4 o superior (`@opencode/plugin` 2.4).
- Solo parte TUI: no añade herramientas al servidor ni toca el modelo.
- Si un slot desaparece en una versión futura, la contribución se degrada sin romper la TUI.

## Desarrollo

```bash
npm install
npx tsc --noEmit
```

Licencia MIT.
