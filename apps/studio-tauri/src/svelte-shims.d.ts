declare module "*.svelte" {
  import type { Component } from "svelte";
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const component: Component<any, any, any>;
  export default component;
}

declare module "*.css" {
  const styles: string;
  export default styles;
}

declare module "*?raw" {
  const text: string;
  export default text;
}

declare module "*?worker" {
  const WorkerCtor: { new (): Worker };
  export default WorkerCtor;
}

declare module "*.pdf?no-inline" {
  const url: string;
  export default url;
}
