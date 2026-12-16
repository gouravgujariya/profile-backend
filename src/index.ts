/**
 * profile-api — Worker entry point.
 *
 * Request flow:  frontend Worker --(service binding)--> this Worker --> D1
 * This Worker has no public URL; see wrangler.jsonc.
 */
import { createApp } from "./app";

const app = createApp();

export default {
  fetch: app.fetch,
} satisfies ExportedHandler<Env>;
