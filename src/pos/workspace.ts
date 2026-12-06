import brand from "@/domain/brand.json";
// sessionStorage survives reload, but browsers can copy it when duplicating a
// tab. A cart-scoped lock gives the duplicate a new identity, without restricting
// the number of POS tabs. The separate shop-till lock is optional.
import { database } from "./storage";

export async function claimWorkspace() {
  if (!navigator.locks)
    throw Error(
      "This browser needs Web Locks to keep POS carts safe. Use current Chrome or Safari.",
    );
  let id = sessionStorage.getItem(`${brand.site.namespace}-pos-workspace`);
  if (
    !id &&
    (matchMedia("(display-mode: standalone)").matches ||
      (navigator as Navigator & { standalone?: boolean }).standalone === true)
  ) {
    // A fresh installed-app launch may have no sessionStorage. Keep its main
    // draft identity durably; Web Locks still isolate additional app windows.
    const db = await database();
    const tx = db.transaction("meta", "readwrite", { durability: "strict" });
    id = (await tx.store.get("installedWorkspace")) || crypto.randomUUID();
    await tx.store.put(id, "installedWorkspace");
    await tx.done;
  }
  id ||= crypto.randomUUID();
  for (;;) {
    const candidate = id;
    const workspace = await new Promise<{
      id: string;
      release: () => void;
    } | null>((resolve, reject) => {
      void navigator.locks
        .request(
          `${brand.site.namespace}-pos-cart:${candidate}`,
          { ifAvailable: true },
          async (lock) => {
            if (!lock) return resolve(null);
            let release!: () => void;
            const held = new Promise<void>((r) => {
              release = r;
            });
            sessionStorage.setItem(`${brand.site.namespace}-pos-workspace`, candidate);
            resolve({ id: candidate, release });
            await held;
          },
        )
        .catch(reject);
    });
    if (workspace) return workspace;
    id = crypto.randomUUID();
  }
}
