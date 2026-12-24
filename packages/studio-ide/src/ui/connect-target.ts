/** What the connection window is opened for (A-49, A-65). */
export type ConnectTarget =
  /** A new server, then its first request. */
  | { readonly kind: "server" }
  /** Address, sign-in and waiting time of a server. */
  | { readonly kind: "settings"; readonly api: string }
  /** A request: a new one, or `endpoint` to change it. Without `api`, the author picks the server. */
  | { readonly kind: "request"; readonly api?: string; readonly endpoint?: string; /** An example answer to start with. */ readonly answer?: string };
