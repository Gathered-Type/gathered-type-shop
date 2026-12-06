// Opens ABA PayWay's own checkout over the page (a window on desktop, a bottom
// sheet on phones) with ABA's documented plugin. If the plugin cannot load, the
// customer continues on ABA's full checkout page instead.
declare const AbaPayway:
  | {
      checkout(): void;
      closeCheckoutByContinueUrl?: () => void;
    }
  | undefined;
let active: { form: HTMLFormElement; overflowY: string } | null = null;
// Presentation only: this never cancels a bank transaction or marks an order paid.
// The inspected PayWay runtime's closeCheckout(false) reloads the whole page;
// its continue-URL close method dismisses both the desktop and mobile views.
export function dismissPayWay() {
  if (!active) return false;
  const current = active;
  active = null;
  try {
    if (typeof AbaPayway !== "undefined")
      AbaPayway.closeCheckoutByContinueUrl?.();
  } catch {
    /* A newer/missing plugin must not hide the confirmed shop order. */
  }
  const overlay = document.getElementById("aba-checkout");
  if (overlay) {
    overlay.replaceChildren();
    overlay.classList.remove("aba-checkout-desktop", "aba-checkout-mobile");
    overlay.style.display = "none";
  }
  const sheet = document.getElementById("aba_checkout_sheet");
  if (sheet) {
    sheet.style.display = "none";
    sheet.setAttribute("aria-hidden", "true");
  }
  document.getElementById("aba_checkout_app")?.replaceChildren();
  current.form.remove();
  document.body.style.overflowY = current.overflowY;
  return true;
}
const PLUGIN = "https://checkout.payway.com.kh/plugins/checkout2-0.js";
let loading: Promise<boolean> | null = null;
function plugin() {
  loading ??= new Promise<boolean>((resolve) => {
    const script = document.createElement("script");
    script.src = PLUGIN;
    script.onerror = () => resolve(false);
    document.head.append(script);
    // The plugin loads its checkout a moment later and defines AbaPayway then.
    const started = Date.now();
    const wait = () =>
      typeof AbaPayway !== "undefined"
        ? resolve(true)
        : Date.now() - started > 10_000
          ? resolve(false)
          : window.setTimeout(wait, 150);
    wait();
  }).then((ready) => {
    if (!ready) loading = null;
    return ready;
  });
  return loading;
}
export async function openPayWay(request: {
  action: string;
  values: Record<string, unknown>;
}) {
  dismissPayWay();
  document.getElementById("aba_merchant_request")?.remove();
  const form = document.createElement("form");
  form.id = "aba_merchant_request";
  form.method = "POST";
  form.enctype = "multipart/form-data";
  form.action = request.action;
  const field = (name: string, value: unknown) => {
    const input = document.createElement("input");
    input.type = "hidden";
    input.name = name;
    input.value = String(value);
    form.append(input);
  };
  // view_type is not signed; the plugin chooses its own view.
  for (const [name, value] of Object.entries(request.values))
    if (name !== "view_type") field(name, value);
  document.body.append(form);
  const session = { form, overflowY: document.body.style.overflowY };
  active = session;
  const ready = await plugin();
  // Navigating away or a verified completion while the script loads must not
  // open an old bank screen over a different order.
  if (active !== session || !form.isConnected) return "closed" as const;
  if (ready) {
    form.target = "aba_webservice";
    try {
      AbaPayway!.checkout();
    } catch (error) {
      dismissPayWay();
      throw error;
    }
    return "window" as const;
  }
  if (request.values.view_type) field("view_type", request.values.view_type);
  form.submit();
  return "page" as const;
}
