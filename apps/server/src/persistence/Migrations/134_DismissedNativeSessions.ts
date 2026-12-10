import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE dismissed_native_sessions (
      provider TEXT NOT NULL,
      provider_instance_id TEXT NOT NULL,
      provider_session_id TEXT NOT NULL,
      dismissed_at TEXT NOT NULL,
      PRIMARY KEY (provider, provider_instance_id, provider_session_id)
    ) WITHOUT ROWID
  `;
});
