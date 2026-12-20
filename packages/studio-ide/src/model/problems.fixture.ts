/** An app with three semantic errors: a widget prop, an action and a trigger (tests only). */
export const BROKEN = `app "P" version "0.1.0" start Main

station Main {
  title = "Main"

  local {
    n: Int = 0
  }

  layout {
    Grid(cols: 12) {
      Text#msg(text: nope)
      Button#go(text: "Go")
    }
  }

  events {
    on go.clicked {
      set local.n = local.missing + 1
    }
  }
}

station Other {
  title = "Other"
}
`;
