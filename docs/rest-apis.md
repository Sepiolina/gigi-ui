# Calling a normal REST API

How to describe the requests of an ordinary REST server in a `.gembarq` app. The example
[`rest_orders`](../examples/rest_orders.gembarq) uses most of this page: it lists, searches, pages,
opens, creates, changes and deletes work orders.

There are four ways to add requests. They write the same code.

- **From an event:** in Studio's Events, **+ Action**, then **Send a request to a server…**. Paste the
  address, such as `http://erp.local:8080/orders?page=1`, and press **Add to the event**. Studio finds
  the server the address belongs to, or adds it. The rest is optional: an example answer to use its
  values, and headers and more under **More options**. To change it later, click the step
  ("Ask Erp for …"), then **Change the request or its server…**.
- **From an OpenAPI file:** select the server in Studio's outline, then **From an OpenAPI file…**.
  Names, types, headers, lists and web forms are read from the file.
- **From the server's page:** select the server in the outline, then **Add a request**. Type the names as the server spells them (`pageSize`,
  `If-Match`) and paste one real answer. Studio makes the types.
- **In code**, as below.

## The server

```text
api OrderServer {
  base_url = config.orders_url          // each client PC sets the address
  auth = profile("orders")              // the key stays on the client PC
  timeout = 5s
  retry = { max: 2, backoff: 300ms }    // only for requests that are safe to send twice
  json_case = "camel"                   // the server writes partNo, the app part_no
}
```

**Several servers.** An app can have any number of `api` blocks, one for each server, and each has its
own address, sign-in and waiting time. Events run side by side, so a slow server does not hold up a
request to another one. Inside one event the requests run one after another, because the next step may
need the answer. To ask two servers at once, use two events.

```text
api Erp {
  base_url = config.erp_url
  auth = profile("erp")
}

api Quality {
  base_url = config.quality_url
  auth = profile("quality")
}
```

## The requests

| The server's documentation says | Write |
| --- | --- |
| `GET /orders/{id}` | `GET order(id: String) "/orders/{id}" -> Order` |
| `GET /orders?page=1&pageSize=8` | `GET orders(page: Int, page_size as "pageSize": Int) "/orders" -> OrderPage` |
| A value after `?` that may be left out | `q: String?` (nothing is sent for `none`) |
| `?status=open&status=hold` | `status: List<Status>` (an empty list sends nothing) |
| `?tag[]=a&tag[]=b` | `tags as "tag[]": List<String>` |
| `?status=open,hold` | `status: String`, called with `join(["open", "hold"], ",")` |
| Fixed words, such as `open` and `on-hold` | `enum Status { Open = "open", OnHold = "on-hold" }`, used as the type |
| `POST /orders` with a JSON body | `POST create(order: NewOrder) "/orders" -> Order` |
| `POST /orders?dryRun=true` with a body | `POST create(query dry_run as "dryRun": Bool, order: NewOrder) "/orders" -> Order` |
| `PATCH`, only the fields that change | a type with `?` on every field, and `{ omit_none = true }` after the answer |
| A header, such as `If-Match: 3` | `header version as "If-Match": Int` |
| `DELETE /orders/{id}`, answers 204 | `DELETE remove(id: String) "/orders/{id}" -> Unit` |
| A web form (`x-www-form-urlencoded`) | `POST login(user as "username": String, pin: String) "/login" form -> Session` |
| An upload (`multipart/form-data`) | `POST attach(id: String, photo: File, note: String?) "/orders/{id}/files" multipart -> Unit` |
| A file as the answer | `GET label(id: String) "/orders/{id}/label.pdf" -> File` |

`as "…"` is needed only when the server's name cannot be a name in the app, or when you want a nicer
one. A field of a body takes its server name in the type: `part_no as "PartNumber": String`.

**`none` in a body** is sent as `null`, which many servers read as "clear this field". With
`omit_none = true`, on one request or on the whole `api`, the field is left out instead.

## Signing in

The app names a sign-in, and each client PC says what it is in `instancer.toml`. Use one of these:

```toml
[profiles.orders]
headers = { "X-Api-Key" = "env:ORDERS_KEY" }                        # a key in a header
# bearer = "env:ORDERS_TOKEN"                                       # Authorization: Bearer …
# basic  = { user = "station-7", password = "env:ORDERS_PASSWORD" } # user name and password
```

`env:NAME` reads an environment variable of the PC, and `file:PATH` a file.

## When something goes wrong

```text
match await OrderServer.update(order.id, order.version, changes) {
  Ok(saved) => set local.order = saved
  Err(Status(412, _)) => set local.problem = "Somebody else changed this order."
  Err(e) => set local.problem = "Not saved: {e.message}"
}
```

`e.message` is the server's own text when its answer has a `message`, `detail` or `error`.
`Err(Timeout)` and `Err(Network(_))` say that there was no answer.

## A made-up server in Preview

The **Servers** tab of Preview lists every request. Press the green **Works** next to one to see what
your app does when the server has nothing, says no, is too slow or is off. The switch of a server does
it for all its requests. A switch is only for now and is not saved; **Put all back** ends it.

Open a request to change what it answers. The answer is a form with the fields your app declares.
**Another answer** adds one for certain calls, or a ready-made problem such as "fails twice and then
works". **Try it** sends the request without playing the app, and shows what came back. Your app and
its rows do not notice.

The **Data** tab has the rows as a table. Type in it, or paste rows from a spreadsheet. While the app
plays, **Now** shows what it changed; keep that as the start, or start again.
Studio compares both tabs with the app. It names an answer that the app could not read, a case that
never has a turn and the like, and **Make it fit** mends what it can.
**Network** in the simulator adds the delays of a factory network, weak Wi-Fi or a cable that is out.
The forms write `<app>.mocks.json`, and **As text** shows it. This is what stands in it.

Fixed answers are enough for most requests. For a resource whose rows are added, changed and deleted,
describe a **collection** in `<app>.mocks.json`. Preview then behaves like a small REST server, and
forgets the changes when it closes.

```json
{
  "scenarios": { "normal": { "OrderServer.*": [{ "collection": "orders" }] } },
  "collections": {
    "orders": {
      "path": "/orders",
      "key": "id",
      "answer": { "items": "$rows", "total": "$total" },
      "new": { "status": "open", "version": 1, "updatedAt": "$now" },
      "rows": [{ "id": "WO-1001", "partNo": "PCB-100", "status": "open", "version": 1 }]
    }
  }
}
```

- **List:** a value after `?` that names a field filters by it. `q` or `search` looks in all fields,
  `sort=name` or `sort=-name` sorts, and `page` with `pageSize`, `per_page` or `limit` pages. Without
  `answer` the list itself is the answer.
- **Create** gives the next key (`WO-1002`) and the fields of `new`. **Change** merges the fields it
  gets and raises `version`. An `If-Match` that is not the row's version answers 412.
- A key that is not there answers 404, and one that is taken 409.

To try the example with a real server on your own computer, start the one in this repository and set
`http://localhost:8080/api` as the address:

```bash
cargo run -p gembarq-mock-server
```

## What an app cannot do yet

- Read the headers of an answer (`Location`, `Link`, `ETag`, `X-Total-Count`). Use a server that also
  says it in the body.
- Wait as long as a `429` answer asks (`Retry-After`). It is an `Err(Status(429, _))` like any other.
- Send XML, GraphQL as a language of its own (a GraphQL request is a `POST` with a JSON body, which
  works), `HEAD` or `OPTIONS`.
- Keep cookies between requests.
