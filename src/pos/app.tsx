import {
  PosLanguageProvider,
  PosLanguageSelect,
  usePosCatalogLanguage,
  usePosCopy,
} from "./language";
import { type Gateway,gatewayNames } from "@/domain/payment-options";
import { brandFilename } from "@/domain/brand-filename";
import brand from "@/domain/brand.json";
import { watchLoadingMotion } from "@/components/ui/loading-motion";
import { LoadingWait } from "@/components/ui/loading";
import { Form } from "@/components/ui/form";
import { FormLabel } from "@/components/ui/form-label";
import { PosDiscountEditor } from "./discount";
import { createUpdateGate, type UpdateGate } from "./update-gate";
import { verifyRuntimeVersion } from "./pwa";
import { PosOrders } from "./orders";
import { ClipboardList } from "lucide-react";
import { searchProducts } from "../domain/search";
import { EmptyState } from "@/components/ui/empty-state";
import { Button } from "@/components/ui/button";
import { QuantityStepper } from "@/components/ui/quantity-stepper";
import { Input } from "@/components/ui/input";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group";
import { FileDropzone } from "@/components/ui/file-dropzone";
import { SelectField } from "@/components/ui/select-field";
import { CustomerLookup } from "@/components/customer-lookup";
import { SalesReceipt } from "@/components/sales-receipt";
import { StatusMessage } from "@/components/ui/status-message";
import { api } from "./api";
import { signIn } from "@/components/staff-sign-in";
import { useHumanCheck } from "@/components/turnstile";
import type { ReceiptIdentity } from "@/domain/receipts";
import React, { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  Search,
  ScanBarcode,
  ShoppingBag,
  Wifi,
  WifiOff,
  Printer,
  RefreshCw,
  Pause,
  Download,
  FileUp,
  Settings,
  ArrowLeft,
  Trash2,
} from "lucide-react";
import {
  database,
  initializeWorkspace,
  savePreparation,
  workspaceKey,
  recordSyncResult,
  commitSale,
  updateCart,
  holdCart,
  resumeCart,
  exportRecovery,
  restoreRecovery,
  saveForReload,
} from "./storage";
import { quoteDraft } from "./quote";
import { protectTillKeyboard } from "./scanner-keyboard";
import { claimWorkspace } from "./workspace";
import { cacheCovers, ensureOfflineShell, type CoverProgress } from "./pwa";
import {
  InstallPos,
  PosUpdates,
  PosRestartStatus,
  PreparationProgress,
  usePosPwa,
  type Preparation,
} from "./pwa-controls";
import { cashSettlement, formatMoney, parseMoney } from "../domain/money";
import type { CartItem, OfflineSale, Product, Quote } from "../domain/types";
import { titleOf } from "../domain/types";
import { formatTaxPercent } from "../domain/tax";
import "./style.css";
function App() {
  const t = usePosCopy();
  const catalogLanguage = usePosCatalogLanguage();
  const pwa = usePosPwa();
  const updateGate = useRef<UpdateGate | null>(null);
  const [orderBusy, setOrderBusy] = useState(false);
  const [discountEditing, setDiscountEditing] = useState(false);
  const [preparation, setPreparation] = useState<Preparation | null>(null);
  const [covers, setCovers] = useState<CoverProgress | null>(null);
  const [persistentStorage, setPersistentStorage] = useState<boolean | null>(
    null,
  );
  const [loaded, setLoaded] = useState(false),
    [snapshot, setSnapshot] = useState<any>(null),
    [device, setDevice] = useState(""),
    [session, setSession] = useState<any>(null),
    [items, setItems] = useState<CartItem[]>([]),
    [search, setSearch] = useState(""),
    [online, setOnline] = useState(navigator.onLine),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [view, setView] = useState("sale"),
    [queue, setQueue] = useState<any[]>([]),
    [held, setHeld] = useState<any[]>([]),
    [receipt, setReceipt] = useState<
      (OfflineSale & { receipt?: ReceiptIdentity; donationMode?: boolean }) | null
    >(null),
    [usd, setUsd] = useState(""),
    [khr, setKhr] = useState(""),
    [change, setChange] = useState<"USD" | "KHR">("USD"),
    [cashier, setCashier] = useState<any>(null),
    [owner, setOwner] = useState(false),
    [phone, setPhone] = useState(""),
    [organization, setOrganization] = useState("");
  const [clock, setClock] = useState(Date.now);
  const [recoveringAccess, setRecoveringAccess] = useState(false);
  const accessAttempt = useRef("");
  const [bankOrder, setBankOrder] = useState<any>(null);
  const [customerName, setCustomerName] = useState("");
  const [customerEmail, setCustomerEmail] = useState("");
  const [customerProfileId, setCustomerProfileId] = useState("");
  const customerWrite = useRef(0);
  const [mobilePane, setMobilePane] = useState<"books" | "sale">("books");
  const workspace = useRef("");
  const key = (name: string) => workspaceKey(name, workspace.current);
  const [lockError, setLockError] = useState("");
  const [restoring, setRestoring] = useState(false);
  const [restored, setRestored] = useState("");
  const tillManagement = snapshot?.policy.tillManagementEnabled === true;
  const donationMode = snapshot?.policy.donationMode === true;
  const saleText = (sale: string, donation: string) => t(donationMode ? donation : sale);
  const searchRef = useRef<HTMLInputElement>(null);
  const [scannerNotice, setScannerNotice] = useState(0);
  useEffect(() => {
    let dismiss: ReturnType<typeof setTimeout> | undefined;
    const stop = protectTillKeyboard(() => {
      setScannerNotice((notice) => notice + 1);
      clearTimeout(dismiss);
      dismiss = setTimeout(() => setScannerNotice(0), 6000);
    });
    return () => {
      stop();
      clearTimeout(dismiss);
    };
  }, []);
  const [email, setEmail] = useState(""),
    [password, setPassword] = useState(""),
    [openingUsd, setOpeningUsd] = useState("0"),
    [openingKhr, setOpeningKhr] = useState("0");
  async function read() {
    const db = await database();
    const [snap, d, s, c, rows, hs] = await Promise.all([
      db.get("meta", key("catalog")),
      db.get("meta", key("deviceId")),
      db.get("meta", key("session")),
      db.get("meta", key("cart")),
      db.getAll("sales"),
      db.getAll("held"),
    ]);
    setBankOrder(await db.get("meta", key("pendingBank")));
    const customer = await db.get("meta", key("customer"));
    setCustomerName(customer?.name || "");
    setCustomerEmail(customer?.email || "");
    setCustomerProfileId(customer?.profileId || "");
    setPhone(customer?.phone || "");
    setOrganization(customer?.organization || "");
    setDiscount(await db.get("meta", key("discount")));
    const reloadDraft = await db.get("meta", key("reloadDraft"));
    if (
      c?.length &&
      reloadDraft &&
      reloadDraft.checkoutId === (await db.get("meta", key("checkoutId")))
    ) {
      setUsd(reloadDraft.usd || "");
      setKhr(reloadDraft.khr || "");
      setChange(reloadDraft.change === "KHR" ? "KHR" : "USD");
    } else if (snap?.policy.changeCurrency) {
      setChange(snap.policy.changeCurrency);
    }
    await db.delete("meta", key("reloadDraft"));
    setSnapshot(snap || null);
    setDevice(d || "");
    setSession(s || null);
    setItems(c || []);
    setQueue(rows);
    setHeld(hs);
    setLoaded(true);
  }
  useEffect(() => {
    let live = true;
    let release = () => {};
    const gate = createUpdateGate();
    void (async () => {
      await gate.acquire();
      if (!live) return gate.release();
      await verifyRuntimeVersion();
      if (!live) return gate.release();
      updateGate.current = gate;
      const claimed = await claimWorkspace();
      release = claimed.release;
      if (!live) return release();
      workspace.current = claimed.id;
      await initializeWorkspace(claimed.id);
      if (live) await read();
    })().catch((e) => {
      setError(`Storage unavailable: ${e.message}`);
      setLoaded(true);
    });
    const on = () => setOnline(navigator.onLine);
    window.addEventListener("online", on);
    window.addEventListener("offline", on);
    return () => {
      live = false;
      release();
      gate.release();
      window.removeEventListener("online", on);
      window.removeEventListener("offline", on);
    };
  }, []);
  useEffect(() => {
    if (!loaded || !workspace.current) return;
    if (!tillManagement) {
      setOwner(true);
      setLockError("");
      return;
    }
    let live = true;
    let release = () => {};
    setOwner(false);
    void navigator.locks
      .request(`${brand.site.namespace}-pos-till`, { ifAvailable: true }, async (lock) => {
        if (!live) return;
        if (!lock) {
          setLockError(
            "This till is open in another tab. Close the other tab, then reload to sell here.",
          );
          return;
        }
        setLockError("");
        setOwner(true);
        await new Promise<void>((r) => {
          release = r;
        });
      })
      .catch((e) => live && setLockError(e.message));
    return () => {
      live = false;
      release();
    };
  }, [loaded, tillManagement]);
  useEffect(() => {
    if (online && loaded && device) void sync();
  }, [online, loaded, device]);
  useEffect(() => {
    void navigator.storage
      ?.persisted?.()
      .then(setPersistentStorage)
      .catch(() => {});
  }, []);
  useEffect(() => {
    if (!online || !snapshot) return;
    const controller = new AbortController();
    void cacheCovers(
      snapshot.products.map((p: Product) => p.images[0]).filter(Boolean),
      controller.signal,
      setCovers,
    ).catch(() => setCovers(null));
    return () => controller.abort();
  }, [online, snapshot]);
  useEffect(() => {
    const refresh = async () => {
      const db = await database();
      const [sales, carts] = await Promise.all([
        db.getAll("sales"),
        db.getAll("held"),
      ]);
      setQueue(sales);
      setHeld(carts);
    };
    const onChange = () => {
      void refresh().catch((e) => setError(e.message));
    };
    const channel =
      typeof BroadcastChannel !== "undefined"
        ? new BroadcastChannel(`${brand.site.namespace}-pos-updates`)
        : null;
    if (channel) channel.onmessage = onChange;
    window.addEventListener("focus", onChange);
    return () => {
      channel?.close();
      window.removeEventListener("focus", onChange);
    };
  }, []);
  const [discount, setDiscount] = useState<OfflineSale["discount"]>();
  async function changeDiscount(next: OfflineSale["discount"]) {
    if (busy || !owner) return false;
    setBusy(true);
    try {
      if (next && !snapshot?.policy.canDiscount)
        throw Error(
          "Refresh POS access or ask a manager before applying a discount.",
        );
      const db = await database();
      if (await db.get("meta", key("bankIntent")))
        throw Error(
          "Retry the pending bank checkout before changing the cart.",
        );
      const tx = db.transaction("meta", "readwrite", { durability: "strict" });
      if (next) await tx.store.put(next, key("discount"));
      else await tx.store.delete(key("discount"));
      await tx.store.put(crypto.randomUUID(), key("checkoutId"));
      await tx.done;
      setDiscount(next);
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  }
  const products: Product[] = snapshot?.products || [];
  let quote: Quote | null = null;
  let quoteError = "";
  try {
    if (items.length)
      quote = quoteDraft(
        products,
        items,
        Boolean(snapshot?.policy.canDiscount),
        discount,
      );
  } catch (e) {
    quoteError = (e as Error).message;
  }
  const expired = !snapshot || Date.parse(snapshot.policy.expiresAt) <= clock;
  useEffect(() => {
    const refresh = () => setClock(Date.now());
    refresh();
    const expiry = Date.parse(snapshot?.policy.expiresAt);
    const timer =
      Number.isFinite(expiry) && expiry > Date.now()
        ? setTimeout(refresh, expiry - Date.now() + 50)
        : undefined;
    window.addEventListener("focus", refresh);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("focus", refresh);
    };
  }, [snapshot?.policy.expiresAt, online]);
  const pending = queue.filter((x) => !x.acknowledged);
  const filtered = searchProducts(
    products.filter((p) => p.active && !p.ebookOnly),
    search,
    snapshot?.policy.khmerSearchEnabled === true,
    snapshot?.policy.khmerSearchWords,
  ).slice(0, 70);
  async function persist(change: (cart: CartItem[]) => CartItem[]) {
    try {
      setItems(await updateCart(change, workspace.current));
    } catch (e) {
      setError(`Cart could not be saved: ${(e as Error).message}`);
    }
  }
  function add(p: Product) {
    if (!owner) return;
    if (p.ebookOnly) {
      setError(
        "This book is eBook only. Download it from the shop; it cannot be sold at POS.",
      );
      return;
    }
    const price = p.posPrice ?? p.price;
    void persist((current) => {
      const old = current.find((x) => x.productId === p.id);
      return old
        ? current.map((x) =>
            x.productId === p.id ? { ...x, quantity: x.quantity + 1 } : x,
          )
        : [
            ...current,
            {
              productId: p.id,
              quantity: 1,
              chosenPrice:
                p.posPrice !== null ||
                (p.posChoices.length ? p.posChoices : p.choices).includes(
                  price,
                ) ||
                !(p.posChoices.length ? p.posChoices : p.choices).length
                  ? price
                  : (p.posChoices.length ? p.posChoices : p.choices)[0],
            },
          ];
    });
    setSearch("");
    searchRef.current?.focus();
  }
  // Prepares (or refreshes) this till for a signed-in staff member.
  async function prepare(user: any, keepView = false) {
    const started = Date.now();
    const step = (number: number, label: string, detail?: string) =>
      setPreparation({ step: number, label, detail, started });
    step(1, "Checking this POS", "Authorizing this staff member and device");
    const db = await database();
    let id =
      snapshot?.policy.staffId === String(user.id)
        ? device
        : (await db.get("meta", key(`enrollment:${user.id}`))) || "";
    if (!id) {
      const enrolled = await api(
        "pos/enroll",
        {
          name: `Shop till ${new Date().toLocaleDateString()}`,
        },
        45000,
      );
      id = enrolled.deviceId;
      // Retain a retryable enrollment separately from the active authorization.
      await db.put("meta", id, key(`enrollment:${user.id}`));
    }
    step(2, "Downloading catalog & policies");
    const snap = await api(`pos/catalog?deviceId=${id}`, undefined, 45000);
    const expiry = Date.parse(snap.policy.expiresAt);
    if (!Number.isFinite(expiry) || expiry <= Date.now())
      throw Error(
        "POS access could not be renewed. Check this device’s date and time, then reconnect.",
      );
    step(
      3,
      "Saving the offline app",
      "App and receipt fonts are required; book covers download afterward",
    );
    await ensureOfflineShell((done, total) =>
      step(
        3,
        "Saving the offline app",
        `${done} of ${total} required files saved`,
      ),
    );
    step(
      4,
      "Saving on this device",
      `${snap.products.length} books and current sales policies`,
    );
    await savePreparation(workspace.current, snap, snap.session);
    setCashier(user);
    setDevice(id);
    setSnapshot(snap);
    if (snap.policy.changeCurrency) setChange(snap.policy.changeCurrency);
    setSession(snap.session || null);
    setClock(Date.now());
    // Persistence is a browser decision, not a prerequisite for a durable commit.
    void navigator.storage
      ?.persist?.()
      .then(setPersistentStorage)
      .catch(() => {});
    step(
      5,
      "Ready for offline sales",
      "Catalog, policies and receipt fonts saved",
    );
    if (!keepView) setView("sale");
  }
  const human = useHumanCheck("staff-login");
  async function login(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setPreparation({
      step: 1,
      label: "Checking staff sign-in",
      started: Date.now(),
    });
    try {
      const d = await signIn(
        email,
        password,
        await human.token(),
        "Sign-in failed. Check your email and password.",
      );
      setPassword("");
      setSignedIn(d.user);
      setOtherAccount(false);
      await prepare(d.user);
    } catch (e) {
      setError((e as Error).message);
      setPreparation((current) =>
        current ? { ...current, failed: true } : null,
      );
    } finally {
      setBusy(false);
    }
  }
  // Staff already signed in to the shop (for example from the back office) do
  // not sign in again; anyone allowed to sell can prepare the till directly.
  const [signedIn, setSignedIn] = useState<any>(null);
  const [checkedSignIn, setCheckedSignIn] = useState(false);
  const [otherAccount, setOtherAccount] = useState(false);
  const signInGeneration = useRef(0);
  useEffect(() => {
    const expired = () => {
      signInGeneration.current++;
      setSignedIn(null);
      setOtherAccount(false);
    };
    window.addEventListener("shop-sign-in-required", expired);
    return () => window.removeEventListener("shop-sign-in-required", expired);
  }, []);
  useEffect(() => {
    if (!online) return;
    let live = true;
    const generation = ++signInGeneration.current;
    fetch("/api/users/me", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        const u = d?.user;
        if (live && generation === signInGeneration.current)
          setSignedIn(
            u && !u.disabled && ["admin", "manager", "cashier"].includes(u.role)
              ? u
              : null,
          );
      })
      .catch(() => undefined)
      .finally(() => live && setCheckedSignIn(true));
    return () => {
      live = false;
    };
  }, [online]);
  // Renew expired offline access for the same signed-in person without making
  // them leave their work or repeatedly retry a failed network request.
  useEffect(() => {
    if (
      !loaded ||
      !online ||
      !expired ||
      !snapshot ||
      busy ||
      orderBusy ||
      otherAccount ||
      !signedIn ||
      String(signedIn.id) !== snapshot.policy.staffId ||
      accessAttempt.current === snapshot.id
    )
      return;
    accessAttempt.current = snapshot.id;
    void renewAccess(signedIn);
  }, [
    loaded,
    online,
    expired,
    snapshot?.id,
    signedIn?.id,
    busy,
    orderBusy,
    otherAccount,
  ]);
  async function renewAccess(user: any) {
    setBusy(true);
    setRecoveringAccess(true);
    setError("");
    try {
      await prepare(user, true);
    } catch (e) {
      setError((e as Error).message);
      setPreparation((current) =>
        current ? { ...current, failed: true } : null,
      );
    } finally {
      setRecoveringAccess(false);
      setBusy(false);
    }
  }
  function openSignIn() {
    setOtherAccount(true);
    setView("settings");
    requestAnimationFrame(() =>
      document.getElementById("pos-staff-email")?.focus(),
    );
  }
  async function recoverAccess() {
    if (busy || orderBusy) return;
    accessAttempt.current = snapshot?.id || "";
    setBusy(true);
    setRecoveringAccess(true);
    setError("");
    try {
      const response = await fetch("/api/users/me", {
        cache: "no-store",
        signal: AbortSignal.timeout(10000),
      });
      if (!response.ok && response.status !== 401 && response.status !== 403)
        throw Error(
          "Could not reconnect. Check your internet connection and try again.",
        );
      const user = response.ok ? (await response.json())?.user : null;
      if (
        !user ||
        user.disabled ||
        !["admin", "manager", "cashier"].includes(user.role)
      ) {
        setSignedIn(null);
        openSignIn();
        return;
      }
      setSignedIn(user);
      // A different person must explicitly prepare under their own identity.
      if (String(user.id) !== snapshot?.policy.staffId) {
        setOtherAccount(false);
        setView("settings");
        return;
      }
      await prepare(user, true);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setRecoveringAccess(false);
      setBusy(false);
    }
  }
  async function prepareSignedIn() {
    setBusy(true);
    setError("");
    try {
      await prepare(signedIn);
    } catch (e) {
      setError((e as Error).message);
      setPreparation((current) =>
        current ? { ...current, failed: true } : null,
      );
    } finally {
      setBusy(false);
    }
  }
  async function openSession() {
    setBusy(true);
    setError("");
    try {
      const s = await api("operations", {
        op: "session-open",
        data: {
          id: crypto.randomUUID(),
          deviceId: device,
          opening: {
            USD: parseMoney(openingUsd),
            KHR: parseMoney(openingKhr, "KHR"),
          },
        },
      });
      const db = await database();
      await db.put("meta", s, key("session"));
      await db.put("meta", s, "session");
      setSession(s);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function sync() {
    if (!navigator.onLine) return;
    try {
      const db = await database();
      const pending = (await db.getAll("sales")).filter((s) => !s.acknowledged);
      for (let i = 0; i < pending.length; i += 25) {
        const batch = pending.slice(i, i + 25);
        const d = await api("pos/sync", { events: batch.map((x) => x.sale) });
        for (const result of d.results) await recordSyncResult(result);
      }
      setQueue(await db.getAll("sales"));
    } catch (e) {
      setError(
        `Sync paused: ${(e as Error).message}. Saved sales remain on this device.`,
      );
    }
  }
  async function complete() {
    if (
      busy ||
      discountEditing ||
      !quote ||
      (tillManagement && !session) ||
      expired ||
      !owner
    )
      return;
    setBusy(true);
    setError("");
    try {
      const store = await database(),
        readTx = store.transaction("meta", "readonly");
      const [
        bankIntent,
        savedItems,
        savedCatalog,
        savedDiscount,
        savedCustomer,
        intent,
      ] = await Promise.all(
        [
          "bankIntent",
          "cart",
          "catalog",
          "discount",
          "customer",
          "checkoutId",
        ].map((k) => readTx.store.get(key(k))),
      );
      await readTx.done;
      if (
        !savedCatalog ||
        Date.parse(savedCatalog.policy.expiresAt) < Date.now()
      )
        throw Error("Refresh this till authorization before selling.");
      const savedQuote = quoteDraft(
        savedCatalog.products,
        savedItems,
        Boolean(savedCatalog.policy.canDiscount),
        savedDiscount,
      );
      if (bankIntent)
        throw Error(
          "A bank checkout is uncertain. Reconnect and retry the bank checkout first.",
        );
      const tenders = [];
      if (usd && parseMoney(usd) > 0)
        tenders.push({ currency: "USD" as const, amount: parseMoney(usd) });
      if (khr && parseMoney(khr, "KHR") > 0)
        tenders.push({
          currency: "KHR" as const,
          amount: parseMoney(khr, "KHR"),
        });
      if (savedQuote.total === 0 && !tenders.length)
        tenders.push({ currency: "USD" as const, amount: 0 });
      const cash = cashSettlement(
        savedQuote.total,
        tenders,
        savedCatalog.policy.rate,
        change,
      );
      const sale: OfflineSale = {
        schema: 1,
        discount: savedDiscount,
        eventId: intent || crypto.randomUUID(),
        deviceId: device,
        ...(savedCatalog.policy.tillManagementEnabled
          ? { sessionId: session?.id }
          : {}),
        catalogId: savedCatalog.id,
        staffId: savedCatalog.policy.staffId,
        occurredAt: new Date().toISOString(),
        ...(savedCustomer?.profileId
          ? { customerId: savedCustomer.profileId }
          : {}),
        quote: savedQuote,
        cash,
        customer: {
          name: savedCustomer?.name || "Guest",
          email: savedCustomer?.email || "",
          phone: savedCustomer?.phone || "",
          organization: savedCustomer?.organization || "",
        },
      };
      const receipt = savedCatalog.policy.receipt;
      const donationMode = savedCatalog.policy.donationMode === true;
      await commitSale(sale, receipt, workspace.current, donationMode);
      setReceipt({ ...sale, receipt, donationMode });
      setItems([]);
      setDiscount(undefined);
      setUsd("");
      setKhr("");
      setPhone("");
      setOrganization("");
      setCustomerName("");
      setCustomerEmail("");
      setCustomerProfileId("");
      const db = await database();
      setQueue(await db.getAll("sales"));
      if (navigator.onLine) void sync();
    } catch (e) {
      setError(`${saleText("Sale was not completed", "Donation was not completed")} · ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  }
  async function hold() {
    if (!owner || busy || !items.length) return;
    try {
      await holdCart(
        phone || `Cart ${new Date().toLocaleTimeString()}`,
        workspace.current,
      );
      setUsd("");
      setKhr("");
      await read();
    } catch (e) {
      setError((e as Error).message);
    }
  }
  async function changeCustomer(
    field: "name" | "email" | "phone" | "organization",
    value: string,
  ) {
    const setters = {
      name: setCustomerName,
      email: setCustomerEmail,
      phone: setPhone,
      organization: setOrganization,
    };
    setters[field](value);
    setCustomerProfileId("");
    await persistCustomer({ [field]: value, profileId: "" });
  }
  async function persistCustomer(patch: Record<string, string>) {
    const write = ++customerWrite.current;
    try {
      const db = await database(),
        tx = db.transaction("meta", "readwrite", { durability: "strict" });
      const pending = await tx.store.get(key("bankIntent"));
      if (pending) {
        await tx.done;
        throw Error(
          "Retry the pending bank checkout before changing customer details.",
        );
      }
      const customer = {
        phone: "",
        organization: "",
        ...(await tx.store.get(key("customer"))),
        ...patch,
      };
      await tx.store.put(customer, key("customer"));
      await tx.store.put(crypto.randomUUID(), key("checkoutId"));
      await tx.done;
      if (write !== customerWrite.current) return;
      setPhone(customer.phone);
      setOrganization(customer.organization);
      setCustomerName(customer.name || "");
      setCustomerEmail(customer.email || "");
      setCustomerProfileId(customer.profileId || "");
    } catch (e) {
      setError((e as Error).message);
    }
  }
  const [gateways,setGateways]=useState<Gateway[]>([]);
  useEffect(()=>{
    let active=true;
    if(online && owner) api("payments/options").then(d=>{if(active)setGateways(d.gateways);}).catch(()=>{if(active)setGateways([]);});
    return ()=>{active=false;};
  },[online,owner]);
  async function bank(payment:Gateway) {
    if (!online || !quote || busy || discountEditing || !owner || expired)
      return;
    setBusy(true);
    setError("");
    try {
      const db = await database();
      let request = await db.get("meta", key("bankIntent"));
      if (!request) {
        const savedCustomer = await db.get("meta", key("customer"));
        request = {
          items,
          locale: "en",
          method: "pickup",
          payment,
          customer: {
            name: savedCustomer?.name || "POS guest",
            phone: savedCustomer?.phone || "In store",
            email: savedCustomer?.email || "",
            organization: savedCustomer?.organization || "",
          },
          ...(savedCustomer?.profileId
            ? { customerId: savedCustomer.profileId }
            : {}),
          key: (await db.get("meta", key("checkoutId"))) || crypto.randomUUID(),
          ...(discount ? { discount } : {}),
        };
        await db.put("meta", request, key("bankIntent"));
      }
      if(request.payment!==payment)throw Error("Retry the original provider for this saved checkout.");
      const d = await api("pos/order", request);
      const pending = { orderId: d.order.id, token: d.token };
      const tx = db.transaction("meta", "readwrite", { durability: "strict" });
      await tx.store.put(pending, key("pendingBank"));
      await tx.store.put([], key("cart"));
      await tx.store.delete(key("bankIntent"));
      await tx.store.delete(key("checkoutId"));
      await tx.store.delete(key("discount"));
      await tx.store.delete(key("customer"));
      await tx.done;
      setBankOrder(pending);
      setItems([]);
      setDiscount(undefined);
      setCustomerName("");
      setCustomerEmail("");
      setCustomerProfileId("");
      setPhone("");
      setOrganization("");
      window.open(`/en/orders/${d.order.id}#${d.token}`, "_blank");
    } catch (e) {
      const failure = e as Error & { status?: number; code?: string };
      const definitive =
        failure.status === 400 ||
        failure.status === 403 ||
        (failure.status === 409 && failure.code === "stock");
      if (definitive)
        await (await database()).delete("meta", key("bankIntent"));
      setError(
        failure.message +
          (definitive
            ? " No bank order was placed. Update the cart."
            : " Retry bank checkout with the same cart; do not collect a second payment."),
      );
    } finally {
      setBusy(false);
    }
  }
  function download(value: unknown, name: string) {
    const a = document.createElement("a");
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(value, null, 2)], { type: "application/json" }),
    );
    a.href = url;
    a.download = name;
    a.click();
    URL.revokeObjectURL(url);
  }
  const updateBlocked =
    busy || orderBusy ? "Finish the current operation before reloading." : "";
  const receiptSynced =
    receipt &&
    queue.some((x) => x.sale.eventId === receipt.eventId && x.acknowledged);
  function restartForUpdate(currentOnly = false) {
    if (updateBlocked) return;
    void pwa.restart(
      updateGate.current,
      () => saveForReload(workspace.current, { usd, khr, change }),
      currentOnly,
    );
  }
  if (!loaded)
    return (
      <LoadingWait
        className="loading"
        label={t("Opening saved POS…")}
        size="large"
        align="center"
      />
    );
  return (
    <div className="pos" inert={pwa.restarting || undefined}>
      <aside className="rail no-print">
        <a className="brand" href="/staff">
          <img
            src={brand.icon}
            width="40"
            height="40"
            alt={brand.name.en}
          />
          <span>{t("Shop POS")}</span>
        </a>
        <Button
          variant="ghost"
          className={view === "sale" ? "active" : ""}
          onClick={() => setView("sale")}
        >
          <ShoppingBag />
          {saleText("Sell", "Take donations")}
        </Button>
        <Button
          variant="ghost"
          className={view === "orders" ? "active" : ""}
          onClick={() => setView("orders")}
        >
          <ClipboardList />
          {t("Orders")}
        </Button>
        <Button
          variant="ghost"
          className={view === "receipts" ? "active" : ""}
          onClick={() => setView("receipts")}
        >
          <Printer />
          {t("Receipts")}
        </Button>
        <Button
          variant="ghost"
          className={view === "queue" ? "active" : ""}
          onClick={() => setView("queue")}
        >
          <RefreshCw />
          <span>{t("Sync")}{pending.length ? ` (${pending.length})` : ""}</span>
        </Button>
        <Button
          variant="ghost"
          className={view === "settings" ? "active" : ""}
          onClick={() => setView("settings")}
        >
          <Settings />
          {t("Setup")}
        </Button>
        <a href="/staff">{t("Back office")}</a>
      </aside>
      <main>
        <StatusMessage className="pos-scanner-notice no-print" tone="warning">
          {scannerNotice ? (
            <span key={scannerNotice}>
              {t(
                "Barcode scanned outside the scan box. Check the field you were in and correct it if needed. Then tap the scan box and scan again.",
              )}
            </span>
          ) : null}
        </StatusMessage>
        <header className="pos-header no-print">
          <div>
            <h1>
              {view === "sale"
                ? t("Shop POS")
                : view === "orders"
                  ? t("Existing orders")
                  : view === "receipts"
                    ? t("Saved receipts")
                    : view === "queue"
                      ? t("Synchronization")
                      : t("POS setup")}
            </h1>
            <span>
              {view === "orders"
                ? t("Current orders · online only")
                : !snapshot
                  ? t("Prepare for online and offline sales")
                  : tillManagement
                    ? session
                      ? t("Session {id}", { id: session.id.slice(0, 8) })
                      : t("Open a cash session to begin")
                    : expired
                      ? saleText("Reconnect to keep selling", "Reconnect to keep taking donations")
                      : saleText("Ready to sell", "Ready to take donations")}
            </span>
          </div>
          <span className={`connection ${online ? "" : "offline"}`}>
            {online ? <Wifi size={16} /> : <WifiOff size={16} />}{" "}
            {online ? t("Online") : t("Offline")} · {pending.length} {" " + t("unsent")}
          </span>
        </header>
        {pwa.updateReady ? (
          <PosUpdates
            pwa={pwa}
            blockedReason={updateBlocked}
            onRestart={() => restartForUpdate()}
            onReloadCurrent={() => restartForUpdate(true)}
            online={online}
            compact
          />
        ) : null}
        {covers && covers.done < covers.total ? (
          <LoadingWait
            className="pos-cover-status no-print"
            label={t("Saving book covers for offline use · {done} of {total}. You can keep selling.", { done: covers.done, total: covers.total })}
          />
        ) : null}
        {error ? (
          <div className="alert no-print" role="alert">
            {t(error)}
            <Button
              variant="outline"
              onClick={() => setError("")}
              aria-label={t("Dismiss")}
            >
              ×
            </Button>
          </div>
        ) : null}
        {lockError ? (
          <p className="alert" role="alert">
            {t(lockError)}
          </p>
        ) : null}
        {bankOrder ? (
          <StatusMessage className="bank-order no-print" tone="info">
            {t("Bank order saved. Verify payment before handover.")}{" "}
            <a
              href={`/en/orders/${bankOrder.orderId}#${bankOrder.token}`}
              target="_blank"
              rel="noreferrer"
            >
              {t("Open last bank order / payment receipt")}
            </a>
          </StatusMessage>
        ) : null}
        {expired && snapshot ? (
          <section
            className="pos-recovery no-print"
            aria-label={t("POS connection recovery")}
          >
            <div>
              <h2>
                {recoveringAccess
                  ? t("Reconnecting your POS…")
                  : t("Reconnect to keep selling")}
              </h2>
              <p>
                {online
                  ? t("Renew your sign-in to keep selling. Your cart and saved receipts stay here.")
                  : t("Connect to the internet to renew POS access. You can still build a cart and open saved receipts.")}
              </p>
            </div>
            <Button
              variant="default"
              disabled={busy || orderBusy}
              pending={recoveringAccess}
              pendingLabel={t("Reconnecting…")}
              onClick={() => void recoverAccess()}
            >
              <RefreshCw size={16} /> {" " + t("Reconnect POS")}
            </Button>
          </section>
        ) : null}
        {!snapshot || view === "settings" ? (
          <div className="setup no-print">
            <h2>{snapshot ? t("POS setup") : t("Set up this POS")}</h2>
            <p>
              {t("Prepare online to install the catalog, policies, and offline receipt fonts. After preparation, this screen shows when the current offline authorization expires.")}
            </p>
            <PosLanguageSelect />
            <InstallPos pwa={pwa} />
            <PosUpdates
              pwa={pwa}
              blockedReason={updateBlocked}
              onRestart={() => restartForUpdate()}
              onReloadCurrent={() => restartForUpdate(true)}
              online={online}
            />
            {online && !checkedSignIn ? (
              <LoadingWait label={t("Checking your sign-in…")} />
            ) : signedIn && !otherAccount ? (
              <div className="signed-in">
                <p>
                  {t("Signed in as")}{" "}
                  <strong>{signedIn.name || signedIn.email}</strong>.
                </p>
                <div className="setup-actions">
                  <Button
                    variant="default"
                    className="primary"
                    disabled={busy || !online || !workspace.current}
                    onClick={prepareSignedIn}
                  >
                    {busy
                      ? t("Preparing…")
                      : snapshot
                        ? t("Refresh this POS")
                        : t("Prepare this POS")}
                  </Button>
                  <Button
                    variant="ghost"
                    disabled={busy}
                    onClick={() => setOtherAccount(true)}
                  >
                    {t("Sign in as someone else")}
                  </Button>
                </div>
              </div>
            ) : (
              <Form onSubmit={login}>
                <FormLabel>
                  {t("Staff email")}
                  <Input
                    id="pos-staff-email"
                    type="email"
                    autoComplete="username"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    required
                  />
                </FormLabel>
                <FormLabel>
                  {t("Password")}
                  <Input
                    type="password"
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                  />
                </FormLabel>
                {human.widget}
                <Button
                  variant="default"
                  className="primary"
                  disabled={busy || !online || !workspace.current}
                >
                  {busy ? t("Preparing…") : t("Sign in & prepare offline")}
                </Button>
              </Form>
            )}
            {preparation ? (
              <PreparationProgress progress={preparation} />
            ) : null}
            {snapshot ? (
              <>
                <p>
                  {t("Catalog") + " "} {new Date(snapshot.policy.expiresAt).toLocaleString()}{" "}
                  {t("expiry ·") + " "} {products.length} {" " + t("products")}
                </p>
                <p>{t("Rate: 1 USD =") + " "} {snapshot.policy.rate} {" " + t("KHR (beta policy)")}</p>
                <p className="muted">
                  {t("Storage protection:")}{" "}
                  {persistentStorage === true
                    ? t("granted by this browser")
                    : t("managed by this browser")}
                  .
                  {covers?.done === covers?.total && covers
                    ? ` ${covers.total - covers.unavailable} of ${covers.total} book covers saved for offline use.`
                    : ""}
                </p>
                <Button
                  variant="outline"
                  onClick={async () =>
                    download(
                      await exportRecovery(),
                      brandFilename(
                        `recovery-${new Date().toISOString().slice(0, 10)}.json`,
                      ),
                    )
                  }
                >
                  <Download size={16} /> {" " + t("Export recovery file")}
                </Button>
                <p className="muted">
                  {t("Recovery files contain private sales and customer information. Keep them in private storage.")}
                </p>
                <div className="pos-restore">
                  <span className="pos-restore-label">
                    {t("Restore recovery file")}
                  </span>
                  <FileDropzone
                    aria-label={t("Restore recovery file")}
                    title={t("Drag a recovery file here, or choose it")}
                    hint={t("The .json file saved with Export recovery file, on this or another till.")}
                    typeName="a recovery file (.json)"
                    accept="application/json,.json"
                    icon={<FileUp size={22} />}
                    busy={restoring ? "Restoring…" : false}
                    onFiles={async ([file]) => {
                      setRestored("");
                      setRestoring(true);
                      try {
                        let data: unknown;
                        try {
                          data = JSON.parse(await file.text());
                        } catch {
                          throw Error(
                            `“${file.name}” is not a recovery file. Choose the .json file saved with Export recovery file.`,
                          );
                        }
                        await restoreRecovery(data);
                        await read();
                        setRestored(`Restored “${file.name}”.`);
                      } catch (e) {
                        setError((e as Error).message);
                      } finally {
                        setRestoring(false);
                      }
                    }}
                  />
                  <StatusMessage>{restored}</StatusMessage>
                </div>
                <p>
                  {t("Till management is") + " "} {tillManagement ? t("on") : t("off")}{t(". Change it in Back office → Settings.")}
                </p>
                {tillManagement ? (
                  <a href="/staff">{t("Close cash session in back office")}</a>
                ) : null}
              </>
            ) : null}
          </div>
        ) : null}
        {snapshot && tillManagement && !session && view === "sale" ? (
          <div className="setup no-print">
            <h2>{t("Open cash session")}</h2>
            <p>{t("Count the starting cash in each currency.")}</p>
            <FormLabel>
              {t("Opening USD")}
              <Input
                inputMode="decimal"
                value={openingUsd}
                onChange={(e) => setOpeningUsd(e.target.value)}
              />
            </FormLabel>
            <FormLabel>
              {t("Opening KHR")}
              <Input
                inputMode="numeric"
                value={openingKhr}
                onChange={(e) => setOpeningKhr(e.target.value)}
              />
            </FormLabel>
            <Button
              variant="default"
              className="primary"
              disabled={!online || busy || !owner}
              onClick={openSession}
            >
              {t("Open session")}
            </Button>
          </div>
        ) : null}
        {snapshot && (!tillManagement || session) && view === "sale" ? (
          <>
            <div
              className="pos-mobile-tabs no-print"
              aria-label={saleText("Sale workspace", "Donation workspace")}
            >
              <Button
                variant="ghost"
                aria-pressed={mobilePane === "books"}
                onClick={() => setMobilePane("books")}
              >
                {t("Books")}
              </Button>
              <Button
                variant="ghost"
                aria-pressed={mobilePane === "sale"}
                onClick={() => setMobilePane("sale")}
              >
                {saleText("Current sale (", "Current donation (")}
                {items.reduce((total, item) => total + item.quantity, 0)})
              </Button>
            </div>
            <fieldset
              className={`sell-grid no-print pane-${mobilePane}`}
              disabled={busy || !owner}
              aria-label={saleText("Book selection and current sale", "Book selection and current donation")}
            >
              <section className="selection">
                <InputGroup
                  className="scan has-[:focus-visible]:ring-input"
                  aria-label={t("Book search")}
                >
                  <InputGroupAddon className="p-0" aria-hidden="true">
                    <Search size={20} />
                  </InputGroupAddon>
                  <InputGroupInput
                    className="pe-0"
                    ref={searchRef}
                    data-pos-scan-input=""
                    autoFocus
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder={t("Scan barcode or search books…")}
                    aria-label={t("Scan barcode or search books")}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                        e.preventDefault();
                        const p = products.find(
                          (p) =>
                            p.sku === search.trim() ||
                            p.barcodes.some(
                              (c) =>
                                c.replace(/[-\s]/g, "").toUpperCase() ===
                                search
                                  .trim()
                                  .replace(/[-\s]/g, "")
                                  .toUpperCase(),
                            ),
                        );
                        if (p) add(p);
                        else if (filtered.length === 1) add(filtered[0]);
                        else
                          setError(
                            "Barcode not found. Search by title or check the label.",
                          );
                      }
                    }}
                  />
                  <InputGroupAddon
                    align="inline-end"
                    className="p-0"
                    aria-hidden="true"
                  >
                    <ScanBarcode size={20} />
                  </InputGroupAddon>
                </InputGroup>
                <div className="pos-books-heading">
                  <h2>{t("Books")}</h2>
                  <span>
                    {filtered.length} {" " + t("shown ·")}{" "}
                    {
                      products.filter(
                        (product) => product.active && !product.ebookOnly,
                      ).length
                    }{" "}
                    {t("in catalog")}
                  </span>
                </div>
                <div className="product-tiles">
                  {filtered.map((p) => (
                    <Button
                      variant="outline"
                      key={p.id}
                      onClick={() => add(p)}
                      disabled={!owner}
                    >
                      <div>
                        {p.images[0] ? (
                          <img
                            src={p.images[0]}
                            alt=""
                            width="80"
                            height="100"
                            loading="lazy"
                          />
                        ) : null}
                      </div>
                      <strong>{titleOf(p, catalogLanguage)}</strong>
                      <span>
                        {formatMoney(p.posPrice ?? p.price)}{" "}
                        <small>
                          {p.managed ? `${p.available ?? 0} available` : ""}
                        </small>
                      </span>
                    </Button>
                  ))}
                  {!filtered.length ? (
                    <div className="pos-no-results">
                      <Search size={26} />
                      <h3>{t("No matching books")}</h3>
                      <p>{t("Try a title, SKU or barcode.")}</p>
                      <Button
                        variant="outline"
                        onClick={() => {
                          setSearch("");
                          searchRef.current?.focus();
                        }}
                      >
                        {t("Clear search")}
                      </Button>
                    </div>
                  ) : null}
                </div>
              </section>
              <section className="sale-panel" id="pos-sale-pane">
                <div className="sale-title">
                  <h2>{saleText("Current sale", "Current donation")}</h2>
                  <Button
                    variant="outline"
                    onClick={hold}
                    disabled={!items.length}
                  >
                    <Pause size={16} /> {" " + t("Hold")}
                  </Button>
                </div>
                <Button
                  type="button"
                  variant="link"
                  className="pos-mobile-books hidden max-[700px]:inline-flex"
                  onClick={() => {
                    setMobilePane("books");
                    requestAnimationFrame(() => searchRef.current?.focus());
                  }}
                >
                  <ArrowLeft size={16} />
                  {t("Scan or add books")}
                </Button>
                {quoteError ? (
                  <p className="alert" role="alert">
                    {quoteError}
                    {discount ? (
                      <Button
                        type="button"
                        variant="outline"
                        disabled={busy || !owner}
                        onClick={() => void changeDiscount(undefined)}
                      >
                        {t("Remove discount")}
                      </Button>
                    ) : null}
                  </p>
                ) : null}
                <div className="sale-items">
                  {items.length ? (
                    items.map((item) => {
                      const p = products.find((p) => p.id === item.productId);
                      if (!p)
                        return (
                          <div className="sale-line" key={item.productId}>
                            <p>
                              {t("Book unavailable in this catalog. Hold this cart for manager review.")}
                            </p>
                            <Button
                              variant="outline"
                              onClick={() =>
                                void persist((current) =>
                                  current.filter(
                                    (x) => x.productId !== item.productId,
                                  ),
                                )
                              }
                            >
                              {t("Remove unavailable book")}
                            </Button>
                          </div>
                        );
                      const choices = [
                        ...new Set([
                          ...(p.posChoices.length ? p.posChoices : p.choices),
                          ...(p.posPrice !== null &&
                          (p.posChoices.length || p.choices.length)
                            ? [p.posPrice]
                            : []),
                        ]),
                      ];
                      return (
                        <div className="sale-line" key={p.id}>
                          <strong>{titleOf(p, catalogLanguage)}</strong>
                          <div className="sale-line-controls">
                            <QuantityStepper
                              value={item.quantity}
                              label={t("Quantity for {sku}", { sku: p.sku })}
                              disabled={busy || !owner}
                              onChange={(n) =>
                                persist((current) =>
                                  current.map((l) =>
                                    l.productId === p.id
                                      ? { ...l, quantity: n }
                                      : l,
                                  ),
                                )
                              }
                            />
                            {choices.length ? (
                              <SelectField
                                aria-label={t("Price for {sku}", { sku: p.sku })}
                                value={item.chosenPrice}
                                onValueChange={(value) =>
                                  persist((current) =>
                                    current.map((l) =>
                                      l.productId === p.id
                                        ? {
                                            ...l,
                                            chosenPrice: Number(value),
                                          }
                                        : l,
                                    ),
                                  )
                                }
                              >
                                {choices.map((c) => (
                                  <option key={c} value={c}>
                                    {formatMoney(c)}
                                  </option>
                                ))}
                              </SelectField>
                            ) : (
                              <span>
                                {formatMoney(
                                  (item.chosenPrice ?? p.price) * item.quantity,
                                )}
                              </span>
                            )}
                            <Button
                              variant="outline"
                              size="sm"
                              className="pos-remove-line"
                              type="button"
                              aria-label={t("Remove {sku}", { sku: p.sku })}
                              disabled={busy || !owner}
                              onClick={() =>
                                persist((current) =>
                                  current.filter((l) => l.productId !== p.id),
                                )
                              }
                            >
                              <Trash2 size={16} aria-hidden="true" />
                              {t("Remove")}
                            </Button>
                          </div>
                        </div>
                      );
                    })
                  ) : (
                    <p className="cart-empty">{saleText("Scan a book to start a sale.", "Scan a book to start a donation.")}</p>
                  )}
                </div>
                {quote ? (
                  <>
                    <PosDiscountEditor
                      value={discount}
                      quote={quote}
                      preview={(next) =>
                        quoteDraft(
                          products,
                          items,
                          Boolean(snapshot.policy.canDiscount),
                          next,
                        )
                      }
                      allowed={!!snapshot.policy.canDiscount}
                      managerRequired={
                        snapshot.policy.cashierDiscountsEnabled === false
                      }
                      disabled={busy || !owner}
                      online={online}
                      onApply={changeDiscount}
                      onRefresh={() => void recoverAccess()}
                      onManager={openSignIn}
                      onEditingChange={setDiscountEditing}
                    />
                    <div className="sale-total">
                      <span>
                        {saleText("Total", "Donation total")}{" "}
                        <small>
                          {quote.taxMode === "none"
                            ? t("no tax")
                            : quote.taxMode === "added"
                              ? `${formatMoney(quote.total - quote.tax)} + ${formatMoney(quote.tax)} tax (${formatTaxPercent(quote.taxRateBps ?? 0)})`
                              : `incl. ${formatMoney(quote.tax)} tax`}
                        </small>
                      </span>
                      <strong>{formatMoney(quote.total)}</strong>
                      <small>
                        {(quote.total * snapshot.policy.rate) / 100} ៛
                      </small>
                    </div>
                    <details className="pos-customer-details" open>
                      <summary>{saleText("Customer details", "Donor details")}</summary>
                      <p className="muted">
                        {saleText(
                          "Find a returning customer or add details for this sale. You can leave these blank.",
                          "Find a returning donor or add details for this donation. You can leave these blank.",
                        )}
                      </p>
                      <CustomerLookup
                        online={online}
                        disabled={busy || !owner}
                        value={customerName}
                        onChange={(name) => changeCustomer("name", name)}
                        onChoose={async (c) =>
                          persistCustomer({
                            name: c.name,
                            phone: c.phone || "",
                            email: c.email || "",
                            organization: c.organization || "",
                            profileId: c.id,
                          })
                        }
                      />
                      {customerProfileId ? (
                        <div className="customer-attached">
                          <span>{saleText("Linked customer:", "Linked donor:") + " "} {customerName}</span>
                          <Button
                            variant="ghost"
                            type="button"
                            onClick={() =>
                              persistCustomer({
                                name: "",
                                phone: "",
                                email: "",
                                organization: "",
                                profileId: "",
                              })
                            }
                          >
                            {t("Clear")}
                          </Button>
                        </div>
                      ) : null}
                      <FormLabel>
                        {t("Phone")}
                        <Input
                          type="tel"
                          autoComplete="off"
                          hint={t("Use a number the shop can reach if needed.")}
                          value={phone}
                          onChange={(e) =>
                            void changeCustomer("phone", e.target.value)
                          }
                        />
                      </FormLabel>
                      <FormLabel>
                        {t("Church / organization")}
                        <Input
                          autoComplete="off"
                          value={organization}
                          onChange={(e) =>
                            void changeCustomer("organization", e.target.value)
                          }
                        />
                      </FormLabel>
                      <FormLabel>
                        {t("Email")}
                        <Input
                          type="email"
                          autoComplete="off"
                          hint={t("Add an email address for the receipt.")}
                          value={customerEmail}
                          maxLength={254}
                          onChange={(e) =>
                            void changeCustomer("email", e.target.value)
                          }
                        />
                      </FormLabel>
                    </details>
                    {discountEditing ? (
                      <p className="muted" role="status">
                        {t("Apply or cancel the discount before taking payment.")}
                      </p>
                    ) : null}
                    <div className="cash-fields">
                      <FormLabel>
                        {t("USD received")}
                        <Input
                          aria-label={t("USD received")}
                          inputMode="decimal"
                          value={usd}
                          onChange={(e) => setUsd(e.target.value)}
                          placeholder="0.00"
                        />
                      </FormLabel>
                      <FormLabel>
                        {t("KHR received")}
                        <Input
                          aria-label={t("KHR received")}
                          inputMode="numeric"
                          value={khr}
                          onChange={(e) => setKhr(e.target.value)}
                          placeholder="0"
                        />
                      </FormLabel>
                    </div>
                    <FormLabel className="change-select">
                      {t("Change currency")}
                      <SelectField
                        aria-label={t("Change currency")}
                        value={change}
                        onValueChange={(value) =>
                          setChange(value as "USD" | "KHR")
                        }
                      >
                        <option>USD</option>
                        <option>KHR</option>
                      </SelectField>
                    </FormLabel>
                    <CashPreview
                      total={quote.total}
                      usd={usd}
                      khr={khr}
                      rate={snapshot.policy.rate}
                      currency={change}
                    />
                    <Button
                      variant="default"
                      className="primary complete"
                      disabled={busy || discountEditing || expired || !owner}
                      onClick={complete}
                    >
                      {busy ? t("Saving…") : saleText("Complete cash sale", "Complete cash donation")}
                    </Button>
                    {gateways.map(g=><Button key={g}
                      variant="ghost"
                      className="bank"
                      disabled={
                        !online || busy || discountEditing || expired || !owner
                      }
                      onClick={()=>bank(g)}
                    >
                      {g==="payway"?t("ABA Pay / KHQR (online)"):gatewayNames[g]}
                    </Button>)}
                  </>
                ) : null}
                {held.length ? (
                  <details>
                    <summary>{t("Held carts (")}{held.length})</summary>
                    {held.map((h) => (
                      <Button
                        variant="ghost"
                        className="held"
                        key={h.id}
                        onClick={async () => {
                          if (!owner || busy) return;
                          try {
                            await resumeCart(
                              h.id,
                              Boolean(snapshot?.policy.canDiscount),
                              workspace.current,
                            );
                            setUsd("");
                            setKhr("");
                            await read();
                          } catch (e) {
                            setError((e as Error).message);
                          }
                        }}
                      >
                        {h.name} · {h.items.length} {" " + t("books")}
                      </Button>
                    ))}
                  </details>
                ) : null}
              </section>
            </fieldset>
            {mobilePane === "books" ? (
              <div className="pos-mobile-sale no-print">
                <Button
                  variant="default"
                  onClick={() => {
                    setMobilePane("sale");
                    requestAnimationFrame(() =>
                      document
                        .getElementById("pos-sale-pane")
                        ?.scrollIntoView({ block: "start" }),
                    );
                  }}
                >
                  <ShoppingBag size={19} />
                  <span>
                    {saleText("Current sale ·", "Current donation ·")}{" "}
                    {items.reduce((total, item) => total + item.quantity, 0)}{" "}
                    {t("books")}
                  </span>
                  <strong>{formatMoney(quote?.total || 0)}</strong>
                </Button>
              </div>
            ) : null}
          </>
        ) : null}
        {snapshot ? (
          <div hidden={view !== "orders"}>
            <PosOrders
              key={snapshot.policy.staffId}
              staffId={snapshot.policy.staffId}
              active={view === "orders"}
              onBusyChange={setOrderBusy}
              online={online}
              onSetup={() => setView("settings")}
            />
          </div>
        ) : null}
        {view === "queue" ? (
          <section className="workspace no-print">
            <h2>{t("Synchronization")}</h2>
            <p>
              {pending.length} {" " + t("sales need acknowledgement. Local receipts remain available after synchronization.")}
            </p>
            <div className="toolbar">
              <Button
                variant="default"
                className="primary"
                disabled={!online || busy}
                onClick={sync}
              >
                <RefreshCw size={16} /> {" " + t("Retry sync")}
              </Button>
              <Button
                variant="outline"
                onClick={async () =>
                  download(
                    await exportRecovery(),
                    brandFilename("recovery.json"),
                  )
                }
              >
                <Download size={16} /> {" " + t("Export recovery")}
              </Button>
            </div>
            {!queue.length ? (
              <EmptyState
                title={t("No sales to synchronize yet")}
                description={t("Completed cash sales will appear here. Saved receipts stay on this device after synchronization.")}
              >
                <Button variant="outline" onClick={() => setView("sale")}>
                  {t("Back to sell")}
                </Button>
              </EmptyState>
            ) : null}
            {queue.map((row) => (
              <div className="queue-row" key={row.sale.eventId}>
                <strong>
                  POS-{row.sale.eventId.replaceAll("-", "").toUpperCase()}
                </strong>
                <span>{formatMoney(row.sale.quote.total)}</span>
                <span>
                  {row.acknowledged
                    ? row.result?.exception || "Acknowledged"
                    : row.error || "Queued"}
                </span>
                <Button
                  variant="outline"
                  onClick={() =>
                    setReceipt({ ...row.sale, receipt: row.receipt, donationMode: row.donationMode })
                  }
                >
                  {t("Receipt")}
                </Button>
              </div>
            ))}
          </section>
        ) : null}
        {view === "receipts" ? (
          <section className="workspace no-print">
            <h2>{t("Receipts")}</h2>
            {!queue.length ? (
              <EmptyState
                title={t("No receipts on this device yet")}
                description={t("Complete a cash sale to save its receipt here. Bank order receipts open from their order link.")}
              >
                <Button variant="outline" onClick={() => setView("sale")}>
                  {t("Back to sell")}
                </Button>
              </EmptyState>
            ) : null}
            {[...queue].reverse().map((row) => (
              <Button
                variant="ghost"
                className="receipt-row"
                key={row.sale.eventId}
                onClick={() =>
                  setReceipt({ ...row.sale, receipt: row.receipt, donationMode: row.donationMode })
                }
              >
                <span>
                  POS-{row.sale.eventId.replaceAll("-", "").toUpperCase()}
                </span>
                <span>{new Date(row.sale.occurredAt).toLocaleString()}</span>
                <strong>{formatMoney(row.sale.quote.total)}</strong>
              </Button>
            ))}
          </section>
        ) : null}
        {receipt ? (
          <div className="receipt-overlay">
            <div className="receipt">
              <div className="receipt-actions no-print">
                <Button variant="outline" onClick={() => setReceipt(null)}>
                  <ArrowLeft size={16} /> {" " + t("Back to till")}
                </Button>
                <Button
                  variant="default"
                  className="primary"
                  onClick={() => window.print()}
                >
                  <Printer size={16} /> {" " + t("Print receipt")}
                </Button>
              </div>
              <SalesReceipt
                identity={receipt.receipt ?? snapshot?.policy.legacyReceipt ?? snapshot?.policy.receipt}
                donationMode={receipt.donationMode}
                reference={`POS-${receipt.eventId.replaceAll("-", "").toUpperCase()}`}
                date={receipt.occurredAt}
                customer={receipt.customer}
                quote={receipt.quote}
                cash={receipt.cash}
                paid
              />
              <StatusMessage
                className="receipt-sync-notice"
                tone={receiptSynced ? "success" : "info"}
              >
                {receiptSynced
                  ? t(receipt.donationMode ? "Donation synced to the shop." : "Sale synced to the shop.")
                  : t(receipt.donationMode ? "Donation saved on this device. Sync pending." : "Sale saved on this device. Sync pending.")}
              </StatusMessage>
            </div>
          </div>
        ) : null}
      </main>
      <PosRestartStatus active={pwa.restarting} />
    </div>
  );
}
function CashPreview({
  total,
  usd,
  khr,
  rate,
  currency,
}: {
  total: number;
  usd: string;
  khr: string;
  rate: number;
  currency: "USD" | "KHR";
}) {
  const t = usePosCopy();
  try {
    const tenders = [];
    if (usd)
      tenders.push({ currency: "USD" as const, amount: parseMoney(usd) });
    if (khr)
      tenders.push({
        currency: "KHR" as const,
        amount: parseMoney(khr, "KHR"),
      });
    const cash = cashSettlement(total, tenders, rate, currency);
    return (
      <p className="change-preview">
        {t("Change:")}{" "}
        {cash.change
          .map((t) => formatMoney(t.amount, t.currency))
          .join(" + ") || "0"}
      </p>
    );
  } catch (e) {
    return <p className="cash-hint">{(e as Error).message}</p>;
  }
}
watchLoadingMotion();
createRoot(document.getElementById("root")!).render(
  <PosLanguageProvider>
    <App />
  </PosLanguageProvider>,
);
