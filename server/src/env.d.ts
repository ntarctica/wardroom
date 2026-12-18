// Bindings that are not in wrangler.jsonc, so `wrangler types` does not generate them.
interface Env {
  /** `local` turns off authentication; absent or any other value is hosted. Set by `verbs/run` and tests only. */
  WARDROOM_MODE?: string;
  /** The setup code secret, set by `verbs/deploy` with `wrangler secret put`. */
  WARDROOM_SETUP_CODE?: string;
  /** `1` makes the worker honour the test clock header. Set only by the contract tests. */
  WARDROOM_TEST?: string;
}
