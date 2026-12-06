import brand from "@/domain/brand.json";
/** Shared while a POS is open; exclusive while its only idle window updates. */
const LOCK = `${brand.site.namespace}-pos-code-update`;
export function createUpdateGate() {
  let sharedTask: Promise<void> | undefined;
  let releaseShared: (() => void) | undefined;
  async function acquire() {
    await new Promise<void>((resolve, reject) => {
      sharedTask = navigator.locks
        .request(
          LOCK,
          { mode: "shared" },
          () =>
            new Promise<void>((release) => {
              releaseShared = release;
              resolve();
            }),
        )
        .then(() => undefined, reject);
    });
  }
  function release() {
    releaseShared?.();
    releaseShared = undefined;
  }
  async function exclusive<T>(action: () => Promise<T>) {
    release();
    await sharedTask;
    try {
      return await navigator.locks.request(
        LOCK,
        { mode: "exclusive", ifAvailable: true },
        async (lock) => {
          if (!lock)
            throw Object.assign(
              Error(
                "Another POS window is using this version. You can keep working here and update later.",
              ),
              { code: "other-pos-window" },
            );
          return action();
        },
      );
    } finally {
      await acquire();
    }
  }
  return { acquire, release, exclusive };
}
export type UpdateGate = ReturnType<typeof createUpdateGate>;
