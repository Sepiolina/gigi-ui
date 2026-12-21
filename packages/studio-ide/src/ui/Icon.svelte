<script lang="ts" module>
  /**
   * Studio's icon set: 24 × 24 outline strokes, drawn with `currentColor` so an icon takes the
   * colour of its text. Shapes follow the common outline-icon conventions authors already know
   * from other editors (open folder, floppy, play, panel toggles).
   */
  export const ICONS = {
    outline: "M3 5h4M3 12h4M3 19h4M10 5h11M10 12h11M10 19h11",
    problems: "M12 3 2.5 20h19L12 3ZM12 10v4.5M12 17.5v.01",
    inspector: "M3 4h18v16H3zM15 4v16M17.5 8h1.5M17.5 11h1.5",
    "panel-left": "M3 4h18v16H3zM9 4v16",
    "panel-bottom": "M3 4h18v16H3zM3 15h18",
    "panel-right": "M3 4h18v16H3zM15 4v16",
    undo: "M9 14 4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 0 11H11",
    redo: "m15 14 5-5-5-5M20 9H9.5a5.5 5.5 0 0 0 0 11H13",
    open: "M3 7V5a1 1 0 0 1 1-1h5l2 2h8a1 1 0 0 1 1 1v2M3 7h18l-2 12H5L3 7Z",
    save: "M5 3h11l5 5v12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h1ZM7 3v5h8V3M7 21v-7h10v7",
    "save-as": "M5 3h11l5 5v5M13 21H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1M7 3v5h8V3M18 16v6M15 19h6",
    format: "M4 6h16M4 10h10M4 14h16M4 18h10",
    play: "M7 4.5v15l12-7.5-12-7.5Z",
    stop: "M6 6h12v12H6z",
    restart: "M3 12a9 9 0 1 0 3-6.7M3 4v5h5",
    publish: "M12 15V3M7 8l5-5 5 5M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4",
    sun: "M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10ZM12 1v2M12 21v2M4.2 4.2l1.4 1.4M18.4 18.4l1.4 1.4M1 12h2M21 12h2M4.2 19.8l1.4-1.4M18.4 5.6l1.4-1.4",
    moon: "M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z",
    close: "M6 6l12 12M18 6 6 18",
    "chevron-right": "m9 6 6 6-6 6",
    "chevron-down": "m6 9 6 6 6-6",
    "chevron-up": "m6 15 6-6 6 6",
    search: "M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14ZM21 21l-4.3-4.3",
    plus: "M12 5v14M5 12h14",
    layout: "M3 4h18v16H3zM3 10h18M10 10v10",
    events: "M13 2 4 14h7l-1 8 9-12h-7l1-8Z",
    preview: "M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12ZM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z",
    code: "m8 7-5 5 5 5M16 7l5 5-5 5",
    check: "M5 12.5 10 17l9-10",
    error: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM15 9l-6 6M9 9l6 6",
    warning: "M12 3 2.5 20h19L12 3ZM12 10v4.5M12 17.5v.01",
    info: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM12 11v6M12 7.5v.01",
    state: "M4 6h10M4 12h16M4 18h7M17 4v4M19 10v4M14 16v4",
    sliders: "M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6",
    station: "M3 5h18v11H3zM8 21h8M12 16v5",
    app: "M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z",
    field: "M4 7h16M4 12h16M4 17h10",
    type: "M5 4h14M12 4v16M9 20h6",
    api: "M4 12h4l2-6 4 12 2-6h4",
    behavior: "M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8ZM12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9 7 7M17 17l2.1 2.1M4.9 19.1 7 17M17 7l2.1-2.1",
    widget: "M4 5h16v14H4zM8 9h8M8 13h5",
    folder: "M3 6a1 1 0 0 1 1-1h5l2 2h9a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6Z",
    keyboard: "M3 6h18v12H3zM7 10h.01M11 10h.01M15 10h.01M7 14h10",
    sparkle: "M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3ZM19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8L19 16Z",
    more: "M5 12h.01M12 12h.01M19 12h.01",
    trash: "M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3",
    zoom: "M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14ZM21 21l-4.3-4.3M8 11h6",
    collapse: "m7 15 5-5 5 5M7 20l5-5 5 5",
    copy: "M9 9h11v11H9zM5 15H4V4h11v1",
    diagram: "M9 3h6v4H9zM3 17h6v4H3zM15 17h6v4h-6zM12 7v5M6 17v-5h12v5",
    "zoom-in": "M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14ZM21 21l-4.3-4.3M8 11h6M11 8v6",
    fit: "M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5",
    pan: "M12 2v20M2 12h20M12 2 9 5M12 2l3 3M12 22l-3-3M12 22l3-3M2 12l3-3M2 12l3 3M22 12l-3-3M22 12l-3 3",
    download: "M12 3v12M7 10l5 5 5-5M4 19h16",
    expand: "m7 9 5 5 5-5M7 4l5 5 5-5",
    filter: "M3 5h18l-7 8v6l-4 2v-8L3 5Z",
    log: "M6 3h9l4 4v14H6V3ZM14 3v5h5M9 12h7M9 16h7",
  } as const;
  export type IconName = keyof typeof ICONS;
</script>

<script lang="ts">
  interface Props {
    name: IconName;
    size?: number;
    /** Accessible label; without one the icon is decorative. */
    label?: string;
  }
  let { name, size = 16, label }: Props = $props();
</script>

<svg
  class="icon-svg"
  width={size}
  height={size}
  viewBox="0 0 24 24"
  fill="none"
  stroke="currentColor"
  stroke-width="1.75"
  stroke-linecap="round"
  stroke-linejoin="round"
  role={label ? "img" : undefined}
  aria-label={label}
  aria-hidden={label ? undefined : "true"}
  focusable="false"
><path d={ICONS[name]} /></svg>
