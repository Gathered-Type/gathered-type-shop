"use client";
import { staffOrderStatus } from "@/staff-languages/order-status";
import { StaffLanguagePicker, useStaffLanguage } from "@/staff-languages/provider";
import { brandFilename } from "@/domain/brand-filename";
import brand from "@/domain/brand.json";
import { StaffSort, useStaffListSort } from "./staff-sort";
import { orderSortFields, sortDate } from "@/domain/list-sorting";
import { AnalyticsSectionSkeleton } from "./analytics-loading";
import { SalesReportSkeleton } from "./sales-report-loading";
import { LoadingWait, SkeletonDataTable, SkeletonText } from "./ui/loading";
import {
  StaffManualRefresh,
  searchDebounce,
  StaffReadStatus,
  useStaffRead,
} from "./staff-read";
import {
  ResellersSkeleton,
  BookShareEntrySkeleton,
  SupportReportSkeleton,
} from "./staff-loading";
import { Form } from "@/components/ui/form";
import { FormLabel } from "@/components/ui/form-label";
import { searchProducts } from "@/domain/search";
import "./staff-cards.css";
import { fulfillmentLabel, paymentLabel } from "./order-labels";
import { taxPolicyFrom } from "@/domain/tax";
import { receiptPaymentMethod } from "@/domain/receipts";
import { EmptyState } from "@/components/ui/empty-state";
import { TableRegion } from "@/components/ui/table-region";
import { DateField } from "@/components/ui/date-field";
import { Input } from "@/components/ui/input";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group";
import { Button } from "@/components/ui/button";
import { SelectField } from "@/components/ui/select-field";
import { flushSync } from "react-dom";
import { usePathname, useRouter } from "next/navigation";
import {
  canAccessStaffSection,
  staffSectionFromLocation,
  staffSectionHref,
  type StaffSection,
} from "@/domain/staff-navigation";
import { lazyStaffSection } from "./lazy-staff-section";
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { SPONSORSHIP_EMAIL_DEFAULTS_CHANGED } from "@/domain/sponsorship-emails";
import { api } from "./shop";
import { SIGN_IN_REQUIRED, requestBlob } from "@/lib/shop-api";
import {
  observeStaffHistory,
  restoreStaffHistory,
  staffHistoryIsRestoring,
  writeStaffHistory,
} from "@/lib/staff-history";
import { formatMoney, parseMoney } from "@/domain/money";
import type { Order, Product } from "@/domain/types";
import { titleOf } from "@/domain/types";
import { newBook } from "@/domain/book-authoring";
import { outOfStock, stockAlert } from "@/domain/catalog";
import { defaultStorefrontSettings } from "@/domain/storefront";
import { BookEditor } from "./book-editor";
import { SponsorshipReview } from "./sponsorship-review";
import type { StaffSponsorshipOrder } from "@/domain/sponsorship";
import { OrderWorkflow } from "./order-workflow";
import {
  StaffDialog,
  StaffDialogScope,
  useStaffConfirmationDialog,
} from "./staff-dialog";
import { StatusMessage } from "./ui/status-message";
import { StaffFeedback, StaffFeedbackSlot } from "./staff-feedback";
import { StaffSessionRecovery } from "./staff-session-recovery";
import { StaffSettings } from "./staff-settings";
import { StaffAccounts } from "./staff-accounts";
import { StaffPages } from "./staff-pages";
import { ChangePassword, ForgotPassword, SignInForm } from "./staff-password";
import { CustomerDirectory } from "./customer-directory";
import { StaffDashboard } from "./staff-dashboard";
import { GuidedOrders } from "./staff-guided-orders";
import { OrderPreparation } from "./order-preparation";
import { OrderCustomerDetails } from "./order-customer-details";
import {
  OrderQueueCard,
  OrderQueueSearch,
  OrderQueueSkeleton,
} from "./order-queue";
import {
  staffTaskQueues,
  taskLabels,
  type StaffTaskQueue,
} from "@/domain/staff-dashboard";
import {
  FulfillmentUndoDialog,
  OrderCancellation,
  ReopenUnpaidDialog,
} from "./order-recovery";
import type { FulfillmentUndo } from "@/domain/fulfillment-undo";
import { Undo2 } from "lucide-react";
import { BookOpenCheck, ChartNoAxesCombined } from "./ui/preserved-icons";
import { OrderBooksPreview } from "./order-books-preview";
import { StockPanel } from "./stock-panel";
import { csv, orderNextStep, isPaid } from "@/domain/operations";
import { defaultAnalyticsFilters } from "@/domain/analytics";
import {
  ClipboardList,
  ChevronDown,
  HeartHandshake,
  LibraryBig,
  BookPlus,
  Wallet,
  RotateCcwClock,
  Settings,
  FileText,
  UserCog,
  KeyRound,
  RefreshCw,
  LogOut,
  Monitor,
  UserRound,
  Menu,
  X,
  UsersRound,
  Gauge,
  TriangleAlert,
  House,
  ArrowLeft,
  Download,
  PackagePlus,
  Truck,
  Pencil,
  Search,
} from "lucide-react";
const Resellers = lazyStaffSection(
  "Resellers",
  () => import("./resellers"),
  <ResellersSkeleton actions />,
);
const BookShare = lazyStaffSection(
  "Book Share",
  () => import("./book-share"),
  <BookShareEntrySkeleton />,
);
const AnalyticsDashboard = lazyStaffSection(
  "Analytics",
  () => import("./analytics-dashboard"),
  <AnalyticsSectionSkeleton />,
);
const SupportReports = lazyStaffSection(
  "Support reports",
  () => import("./support-reports"),
  <SupportReportSkeleton />,
);
const SalesReport = lazyStaffSection(
  "Reports",
  () => import("./sales-report"),
  <SalesReportSkeleton />,
);
const labels: StaffSection[] = [
  "Dashboard",
  "Analytics",
  "Orders",
  "Customers",
  "Sponsorship",
  "Book Share",
  "Resellers",
  "Catalog",
  "Add Book",
  "Cash sessions",
  "Reports",
  "Support reports",
  "Audit",
  "Pages",
  "Staff",
  "Settings",
];
const navigationGroups: { label: string; sections: StaffSection[] }[] = [
  {
    label: "Daily work",
    sections: [
      "Dashboard",
      "Orders",
      "Customers",
      "Sponsorship",
      "Book Share",
      "Resellers",
      "Cash sessions",
    ],
  },
  { label: "Books", sections: ["Catalog", "Add Book"] },
  { label: "Reports", sections: ["Analytics", "Reports", "Support reports"] },
  {
    label: "Administration",
    sections: ["Pages", "Staff", "Settings", "Audit"],
  },
];
const navigationLabel: Record<string, string> = {
  Reports: "Sales reports",
  Audit: "Activity log",
  Reconciliation: "Sync & exceptions",
};
const sectionIcons = [
  House,
  Gauge,
  ClipboardList,
  UsersRound,
  HeartHandshake,
  BookOpenCheck,
  Truck,
  LibraryBig,
  BookPlus,
  Wallet,
  ChartNoAxesCombined,
  HeartHandshake,
  RotateCcwClock,
  FileText,
  UserCog,
  Settings,
];
const sectionHelp: Record<string, string> = {
  Dashboard: "A clear next step for every part of the shop.",
  Analytics: "Visits, sales, customers and the books readers download.",
  Orders: "Prepare, track and fulfill customer orders.",
  Customers:
    "Customer contacts and order history across both shops and the POS.",
  Sponsorship: "Review requests and send price decisions.",
  "Book Share":
    "Free books for ministries and conferences, with stock tracking and reports.",
  Resellers: "Consignment deliveries, books held and reseller accounts.",
  Catalog: "Books, shared stock and storefront visibility.",
  "Cash sessions": "Tills, cash movements and closing counts.",
  Reconciliation: "Review outstanding sync and import exceptions.",
  Reports: "Sales, taxes and exports.",
  "Support reports":
    "Sponsorship, discounts, Book Share and monthly finance reports.",
  Audit: "Review recorded staff operations.",
  Pages: "Shop pages such as privacy and returns, in both languages.",
  Staff: "Staff accounts, roles and invitations.",
  "Add Book": "Create a book, add its files and set up shared stock.",
  Settings: "Store preferences, receipts, email and integrations.",
};
const recordKindLabels: Record<string, string> = {
  "order-email": "Customer order email",
  "staff-order-email": "Staff order notification",
  "support-report-email": "Monthly finance report",
  "payment-check": "Bank payment check",
  "locale-policy": "Storefront policy review",
  "stock-mismatch": "Stock discrepancy",
  "missing-sku": "Missing SKU",
};
const recordKindLabel = (kind: string) =>
  recordKindLabels[kind] || kind.replaceAll("-", " ");
export function Staff() {
  const { t } = useStaffLanguage();
  const router = useRouter();
  const pathname = usePathname();
  const initialSection = staffSectionFromLocation(pathname, "");
  const confirmation = useStaffConfirmationDialog();
  const [emailTarget, setEmailTarget] = useState<{
    sponsorship: boolean;
    reference: string;
  } | null>(null);
  const [changingPassword, setChangingPassword] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [initialDates] = useState(() => defaultAnalyticsFilters());
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [requestedTab, setTab] = useState<StaffSection | "Tasks">(initialSection),
    [orderSearch, setOrderSearch] = useState(""),
    [catalogSearch, setCatalogSearch] = useState(""),
    [order, setOrder] = useState<Order | null>(null),
    [product, setProduct] = useState<Product | null>(null),
    [stockProduct, setStockProduct] = useState<Product | null>(null),
    [from, setFrom] = useState(initialDates.from),
    [to, setTo] = useState(initialDates.to),
    [channel, setChannel] = useState("all");
  const [localeFilter, setLocaleFilter] = useState("all");
  const [paymentFilter, setPaymentFilter] = useState("all");
  const [fulfillmentFilter, setFulfillmentFilter] = useState("all");
  const [methodFilter, setMethodFilter] = useState("all");
  const [scopeFilter, setScopeFilter] = useState(
    initialSection === "Reports" ? "all" : "current",
  );
  const [taskQueue, setTaskQueue] = useState<StaffTaskQueue | null>(null);
  const [guidedOrder, setGuidedOrder] = useState<Order | null>(null);
  const [guidedShare, setGuidedShare] = useState(false);
  const [sponsorshipSearch, setSponsorshipSearch] = useState("");
  const workspaceHeading = useRef<HTMLHeadingElement>(null);
  const menuToggle = useRef<HTMLButtonElement>(null);
  const [reviewOrder, setReviewOrder] = useState<StaffSponsorshipOrder | null>(
    null,
  );
  const emailPreviewLoaded = useCallback(() => {
    setError((current) =>
      current === SPONSORSHIP_EMAIL_DEFAULTS_CHANGED ? "" : current,
    );
  }, []);
  const [reopenAction, setReopenAction] = useState<{
    orderId: string;
    reference: string;
  } | null>(null);
  const [reopenDialog, setReopenDialog] = useState(false);
  const operationLock = useRef(false);
  const correctionsRef = useRef<HTMLDetailsElement>(null);
  const [optimisticOrderId, setOptimisticOrderId] = useState<string | null>(
    null,
  );
  const [unconfirmedUpdate, setUnconfirmedUpdate] = useState<{
    orderId: string;
    command: Record<string, unknown>;
  } | null>(null);
  const [undoAction, setUndoAction] = useState<FulfillmentUndo | null>(null);
  const [undoDialog, setUndoDialog] = useState(false);
  // Re-render when the window closes so a minimized Undo does not outlive it.
  const [, noteUndoExpired] = useState(0);
  const undoExpiresAt = undoAction?.expiresAt;
  const undoAvailable = undoExpiresAt
    ? Date.parse(undoExpiresAt) > Date.now()
    : false;
  useEffect(() => {
    if (!undoExpiresAt) return;
    const remaining = Date.parse(undoExpiresAt) - Date.now();
    if (remaining <= 0) return;
    const timer = setTimeout(() => noteUndoExpired((n) => n + 1), remaining);
    return () => clearTimeout(timer);
  }, [undoExpiresAt]);
  const [orderCorrectionOpen, setOrderCorrectionOpen] = useState(false);
  const [operationStatus, setOperationStatus] = useState("");
  const [orderOffset, setOrderOffset] = useState(0);
  const [orderSort, setOrderSort] = useState("date:desc");
  function changeOrderSort(value: string) {
    setOrderSort(value);
    setOrderOffset(0);
  }
  const [stockFilter, setStockFilter] = useState("all");
  const [showFilters, setShowFilters] = useState(false);
  const [salesMetric, setSalesMetric] = useState<"net" | "count">("net");
  const [manualRefresh, setManualRefresh] = useState(0);
  const [backgroundRefresh, setBackgroundRefresh] = useState(0);
  const [workingOrderId, setWorkingOrderId] = useState<string | null>(null);
  const filters = new URLSearchParams();
  for (const [key, value] of Object.entries({
    queue: requestedTab === "Tasks" ? taskQueue || "" : "",
    q: orderSearch,
    from,
    to,
    channel,
    locale: localeFilter,
    payment: paymentFilter,
    fulfillment: fulfillmentFilter,
    method: methodFilter,
    scope: scopeFilter,
    offset: orderOffset || "",
    sort: orderSort,
  }))
    if (value && value !== "all") filters.set(key, String(value));
  const query = filters.toString();
  const workspace = useStaffRead<any>(
    query,
    (key, signal) =>
      api("staff" + (key ? `?${key}` : ""), undefined, { signal }),
    {
      debounce: searchDebounce,
      observeManual: false,
      errorMessage: (failure): string =>
        !data && (failure as { status?: number }).status === 401
          ? ""
          : (failure as Error).message,
    },
  );
  const data = workspace.lastData;
  const ordersLoading = workspace.loading;
  const currentOrders = workspace.data !== null;
  const setData = workspace.update;
  async function reload() {
    await workspace.revalidate();
    setBackgroundRefresh((n) => n + 1);
  }
  const workspaceStatus = (label: string, indicator: React.ReactNode) => (
    <StaffReadStatus {...workspace} label={label} indicator={indicator} />
  );
  const [entryMode, setEntryMode] = useState<"wizard" | "regular">("wizard");
  const [isNewBook, setIsNewBook] = useState(false);
  const [catalogStatus, setCatalogStatus] = useState("");
  const catalogSearchInput = useRef<HTMLInputElement>(null);
  const catalogEditorTrigger = useRef<string | null>(null);
  const [bookDirty, setBookDirty] = useState(false);
  const [customerDirty, setCustomerDirty] = useState(false);
  const [settingsDirty, setSettingsDirty] = useState(false);
  const [settingsBusy, setSettingsBusy] = useState(false);
  const canAccess = (section: StaffSection) =>
    data &&
    canAccessStaffSection(
      section,
      data.actor.role,
      data.policy?.tillManagementEnabled === true,
    );
  const activeSection = requestedTab === "Tasks" ? "Dashboard" : requestedTab;
  const sectionRestricted = Boolean(
    data && activeSection !== "Analytics" && !canAccess(activeSection),
  );
  const tab = sectionRestricted
    ? "Restricted"
    : requestedTab === "Add Book"
      ? "Catalog"
      : requestedTab;
  const catalogView = tab === "Catalog";
  const visibleOperationStatus =
    catalogView && !product && catalogStatus ? catalogStatus : operationStatus;
  useEffect(() => {
    if (!catalogView || product || !catalogEditorTrigger.current) return;
    const trigger = document.getElementById(catalogEditorTrigger.current);
    catalogEditorTrigger.current = null;
    (trigger ?? catalogSearchInput.current)?.focus();
  }, [catalogView, product]);
  const lowStockThreshold =
    data?.storefront?.lowStockThreshold ??
    defaultStorefrontSettings.lowStockThreshold;
  const catalogSearchMatches = searchProducts(
    (data?.products || []).filter(
      (p: Product) =>
        stockFilter === "all" ||
        (stockFilter === "out"
          ? stockAlert(p, lowStockThreshold) === "out"
          : stockFilter === "low"
            ? stockAlert(p, lowStockThreshold) !== null
            : p.active &&
              !p.ebookOnly &&
              (p.managed || p.components.length) &&
              (p.available ?? 0) < 0),
    ),
    catalogSearch,
    data?.storefront?.khmerSearchEnabled ??
      defaultStorefrontSettings.khmerSearchEnabled,
    data?.khmerSearchWords,
  );
  const catalogStock = new Map<string, { on_hand: number; reserved: number }>(
    (data?.stock || []).map((row: any) => [row.product_id, row]),
  );
  const catalogSorting = useStaffListSort<Product>(
    "catalog",
    catalogSearchMatches,
    [
      { key: "title", label: "Title", value: (p) => titleOf(p, "en") },
      {
        key: "date",
        label: "Publication date",
        type: "date",
        value: (p) => sortDate(p.publishedAt?.en || p.publishedAt?.km),
      },
      { key: "sku", label: "SKU", value: (p) => p.sku },
      {
        key: "posPrice",
        label: "POS price",
        type: "number",
        value: (p) => p.posPrice ?? p.price,
      },
      {
        key: "reserved",
        label: "Reserved",
        type: "number",
        value: (p) =>
          p.ebookOnly || p.components.length
            ? null
            : catalogStock.get(p.id)?.reserved,
      },
      {
        key: "price",
        label: "Web price",
        type: "number",
        value: (p) => p.price,
      },
      {
        key: "available",
        label: "Available stock",
        type: "number",
        value: (p) =>
          p.ebookOnly || (!p.managed && !p.components.length)
            ? null
            : p.available,
      },
      {
        key: "onHand",
        label: "On hand",
        type: "number",
        value: (p) =>
          p.ebookOnly || !p.managed || p.components.length
            ? null
            : catalogStock.get(p.id)?.on_hand,
      },
    ],
    "title:asc",
  );
  const catalogMatches = catalogSorting.rows;
  const sessionSorting = useStaffListSort<any>(
    "cash sessions",
    data?.sessions || [],
    [
      {
        key: "date",
        label: "Opened",
        type: "date",
        value: (s) => sortDate(s.created_at),
      },
      {
        key: "status",
        label: "Status",
        value: (s) => (s.closed_at ? "Closed" : "Open"),
      },
    ],
    "date:desc",
  );
  const auditSorting = useStaffListSort<any>(
    "activity log",
    data?.audit || [],
    [
      {
        key: "date",
        label: "Date",
        type: "date",
        value: (r) => sortDate(r.created_at),
      },
      { key: "actor", label: "Actor", value: (r) => r.actor },
      { key: "action", label: "Action", value: (r) => r.action },
      { key: "target", label: "Target", value: (r) => r.target },
    ],
    "date:desc",
  );
  const workSort = useStaffListSort<any>(
    "import decisions",
    (data?.worklist || []).filter((w: any) => !w.resolved),
    [
      {
        key: "sku",
        label: "SKU",
        value: (w) => w.detail.sku || w.detail.temporarySku || w.id,
      },
      { key: "kind", label: "Type", value: (w) => recordKindLabel(w.kind) },
    ],
    "sku:asc",
  );
  const jobSort = useStaffListSort<any>(
    "pending jobs",
    data?.jobs || [],
    [
      { key: "kind", label: "Type", value: (j) => recordKindLabel(j.kind) },
      { key: "status", label: "Status", value: (j) => j.state },
    ],
    "kind:asc",
  );
  const deviceSort = useStaffListSort<any>(
    "devices",
    data?.devices || [],
    [
      { key: "name", label: "Name", value: (d) => d.name },
      {
        key: "date",
        label: "Authorization expiry",
        type: "date",
        value: (d) => sortDate(d.expires_at),
      },
    ],
    "name:asc",
  );
  const attemptSort = useStaffListSort<any>(
    "bank attempts",
    (data?.attempts || []).filter((t: any) => t.state === "pending"),
    [
      {
        key: "date",
        label: "Date",
        type: "date",
        value: (t) => sortDate(t.created_at),
      },
      {
        key: "amount",
        label: "Amount",
        type: "number",
        value: (t) => t.amount,
      },
    ],
    "date:desc",
  );
  const refundSort = useStaffListSort<any>(
    "refunds",
    data?.refunds || [],
    [
      {
        key: "date",
        label: "Date",
        type: "date",
        value: (r) => sortDate(r.created_at),
      },
      {
        key: "amount",
        label: "Amount",
        type: "number",
        value: (r) => r.amount,
      },
      { key: "method", label: "Method", value: (r) => r.method },
    ],
    "date:desc",
  );
  function clearOrderFilters() {
    setOrderSearch("");
    setFrom("");
    setTo("");
    setChannel("all");
    setLocaleFilter("all");
    setPaymentFilter("all");
    setFulfillmentFilter("all");
    setMethodFilter("all");
    setScopeFilter(tab === "Orders" ? "current" : "all");
    setOrderOffset(0);
  }
  function createBookDraft(mode: "wizard" | "regular") {
    setBookDirty(false);
    setEntryMode(mode);
    setIsNewBook(true);
    setCatalogStatus("");
    setProduct(newBook(crypto.randomUUID()));
  }
  function openBook(book: Product, triggerId: string) {
    catalogEditorTrigger.current = triggerId;
    setCatalogStatus("");
    setIsNewBook(false);
    setEntryMode("regular");
    setProduct(book);
  }
  function clearCatalogSearch() {
    setCatalogSearch("");
    catalogSearchInput.current?.focus();
  }
  function openTask(queue: StaffTaskQueue) {
    if (readTask() !== queue) {
      writeStaffHistory(`/staff?task=${queue}`);
    }
    committedRoute.current = { pathname: "/staff", hash: "", task: queue };
    showTask(queue);
  }
  function showTask(queue: StaffTaskQueue) {
    clearOrderFilters();
    setScopeFilter("all");
    setTaskQueue(queue);
    setGuidedOrder(null);
    setTab("Tasks");
    setOperationStatus("");
  }
  function openHomeSection(section: StaffSection) {
    navigateSection(section);
    setGuidedShare(section === "Book Share");
    if (section === "Catalog") {
      setCatalogSearch("");
      setStockFilter("low");
    }
  }

  function applySection(section: StaffSection) {
    setTab(section);
    setGuidedOrder(null);
    setTaskQueue(null);
    setGuidedShare(false);
    setReviewOrder(null);
    setEmailTarget(null);
    if (section === "Orders" || section === "Reports") {
      setScopeFilter(section === "Orders" ? "current" : "all");
      setOrderOffset(0);
    }
    setOrder(null);
    setCatalogStatus("");
    setProduct(null);
    setStockProduct(null);
    setBookDirty(false);
    setCustomerDirty(false);
    setSettingsDirty(false);
    setMenuOpen(false);
  }

  function readTask() {
    const value = new URLSearchParams(window.location.search).get("task");
    return staffTaskQueues.find((queue) => queue === value);
  }
  const committedRoute = useRef<{
    pathname: string;
    hash: string;
    task?: StaffTaskQueue;
  }>({ pathname: "", hash: "" });
  const unsaved =
    tab === "Customers" && customerDirty
      ? "customer details"
      : tab === "Catalog" && product && bookDirty
        ? "book details"
        : tab === "Settings" && settingsDirty
          ? "settings"
          : null;
  const applyLocation = useEffectEvent(() => {
    if (staffHistoryIsRestoring()) return;
    const { pathname, hash } = window.location;
    const section = staffSectionFromLocation(pathname, hash);
    const task = section === "Dashboard" ? readTask() : undefined;
    const previous = committedRoute.current;
    if (
      previous.pathname === pathname &&
      previous.hash === hash &&
      previous.task === task
    ) {
      observeStaffHistory();
      return;
    }
    const previousSection = staffSectionFromLocation(
      previous.pathname,
      previous.hash,
    );
    if (
      previous.pathname &&
      section !== previousSection &&
      (settingsBusy ||
        (unsaved &&
          !window.confirm(
            `Discard unsaved ${unsaved} and leave this section?`,
          )))
    ) {
      restoreStaffHistory();
      return;
    }
    observeStaffHistory();
    committedRoute.current = { pathname, hash, task };
    if (task) {
      applySection("Dashboard");
      showTask(task);
      return;
    }
    const isOrderSection = section === "Orders" || section === "Sponsorship";
    const orderLink = /^#(orders|sponsorship)\/(.+)$/;
    // Local anchors and nested settings/reseller history keep their parent mounted.
    if (
      previous.pathname &&
      !previous.task &&
      section === previousSection &&
      (!isOrderSection ||
        (!orderLink.test(hash) && !orderLink.test(previous.hash)))
    )
      return;
    if (orderLink.test(previous.hash)) clearOrderFilters();
    catalogEditorTrigger.current = null;
    applySection(section);

    const match = orderLink.exec(hash);
    if (!isOrderSection || !match) return;
    try {
      const reference = decodeURIComponent(match[2]);
      setEmailTarget({ sponsorship: match[1] === "sponsorship", reference });
      clearOrderFilters();
      setScopeFilter("all");
      setOrderSearch(reference);
    } catch {
      /* A malformed reference leaves the ordinary section available. */
    }
  });
  useEffect(() => {
    const read = () => applyLocation();
    read();
    window.addEventListener("popstate", read);
    window.addEventListener("hashchange", read);
    return () => {
      window.removeEventListener("popstate", read);
      window.removeEventListener("hashchange", read);
    };
  }, []);

  function navigateSection(
    section: StaffSection,
    options?: { replace?: boolean },
  ) {
    const href = staffSectionHref(section);
    if (
      window.location.pathname !== href ||
      window.location.hash ||
      (section === "Dashboard" && readTask())
    ) {
      writeStaffHistory(href, options?.replace ? "replace" : "push");
    }
    if (/^#(orders|sponsorship)\//.test(committedRoute.current.hash)) {
      clearOrderFilters();
    }
    committedRoute.current = { pathname: href, hash: "" };
    applySection(section);
  }

  function openNewBook(mode: "wizard" | "regular") {
    navigateSection("Add Book");
    createBookDraft(mode);
  }

  function closeBook() {
    if (isNewBook) navigateSection("Catalog", { replace: true });
    else setProduct(null);
  }

  const mayAddBook = Boolean(canAccess("Add Book"));
  useEffect(() => {
    if (requestedTab !== "Add Book" || !mayAddBook || product) return;
    createBookDraft("wizard");
  }, [requestedTab, mayAddBook, product]);

  useLayoutEffect(() => {
    window.scrollTo({ top: 0, behavior: "instant" });
    if (document.activeElement === document.body)
      workspaceHeading.current?.focus({ preventScroll: true });
  }, [tab, taskQueue]);
  useEffect(() => {
    if (!orderCorrectionOpen || !order) return;
    const frame = requestAnimationFrame(() => {
      correctionsRef.current?.querySelector("summary")?.focus();
      correctionsRef.current?.scrollIntoView({ block: "nearest" });
    });
    return () => cancelAnimationFrame(frame);
  }, [orderCorrectionOpen, order?.id]);
  function openCorrections(selected: Order) {
    setOrder(selected);
    setOrderCorrectionOpen(true);
  }
  async function op(op: string, body: unknown) {
    if (operationLock.current) return false;
    const input = body as Record<string, unknown>;
    if (
      unconfirmedUpdate &&
      (op !== "fulfillment" ||
        input.orderId !== unconfirmedUpdate.orderId ||
        input.state !== unconfirmedUpdate.command.state)
    ) {
      setError(
        "Retry the saved preparation update before saving another change, so no uncertain request is lost.",
      );
      return false;
    }
    operationLock.current = true;
    let optimisticBefore: { orderId: string; fulfillment: string } | null =
      null;
    let retryCommand: Record<string, unknown> | null = null;
    setBusy(true);
    setWorkingOrderId(typeof input.orderId === "string" ? input.orderId : null);
    setError("");
    setOperationStatus("");
    try {
      const command = { ...(body as Record<string, unknown>) };
      const financial = [
        "stock",
        "refund",
        "return",
        "cash-movement",
        "fulfillment",
        "reopen-unpaid",
        "external-paid",
      ].includes(op);
      let storageKey = "";
      if (financial) {
        const signature = JSON.stringify({
          op,
          ...(["fulfillment", "reopen-unpaid", "external-paid"].includes(op)
            ? { actor: data.actor.id }
            : {}),
          data: Object.fromEntries(
            Object.entries(command)
              .filter(
                ([k]) => k !== "key" && !(op === "cash-movement" && k === "id"),
              )
              .sort(([a], [b]) => a.localeCompare(b)),
          ),
        });
        storageKey = `${brand.site.namespace}-pending-operation:` + signature;
        const key = sessionStorage.getItem(storageKey) || crypto.randomUUID();
        sessionStorage.setItem(storageKey, key);
        command[op === "cash-movement" ? "id" : "key"] = key;
      }
      if (
        op === "fulfillment" &&
        ["preparing", "ready"].includes(String(command.state))
      ) {
        const previous = data.orders.find(
          (o: Order) => o.id === command.orderId,
        );
        if (previous) {
          optimisticBefore = {
            orderId: previous.id,
            fulfillment: previous.fulfillment,
          };
          retryCommand = command;
          setOptimisticOrderId(previous.id);
          setData((current: any) => ({
            ...current,
            orders: current.orders.map((o: Order) =>
              o.id === previous.id ? { ...o, fulfillment: command.state } : o,
            ),
          }));
        }
      }
      const result = await api("operations", { op, data: command });
      setWorkingOrderId(null);
      if (
        tab === "Tasks" &&
        op === "fulfillment" &&
        ((taskQueue === "pickup" && command.state === "collected") ||
          (taskQueue === "delivery" && command.state === "delivered"))
      ) {
        setData((current) => {
          const orders = current.orders.filter(
            (o: Order) => o.id !== command.orderId,
          );
          if (orders.length === current.orders.length) return current;
          return {
            ...current,
            orders,
            orderSummary: current.orderSummary && {
              ...current.orderSummary,
              count: Math.max(0, current.orderSummary.count - 1),
            },
          };
        }, query);
      }
      if (unconfirmedUpdate?.orderId === command.orderId)
        setUnconfirmedUpdate(null);
      if (result.undo) setUndoAction(result.undo);
      if (["fulfillment", "person-paid"].includes(op) && result.undo === null)
        setUndoAction(null);
      if (result.reopen) setReopenAction(result.reopen);
      if (op === "reopen-unpaid") {
        setReopenAction(null);
        setReopenDialog(false);
      }
      if (op === "fulfillment-undo") {
        setUndoAction(null);
        setUndoDialog(false);
      }
      const messages: Record<string, string> = {
        "payment-options": "Payment options saved.",
        "external-paid":
          "External payment recorded. Books remain in their current fulfillment stage.",
        "person-paid":
          command.handover === "collected"
            ? "Payment recorded and books marked picked up."
            : "Payment recorded. Books have not been marked handed over.",
        fulfillment: `Order updated: ${fulfillmentLabel(String(command.state))}.`,
        "fulfillment-undo":
          "Status correction saved. Payment and stock records are unchanged.",
        "reopen-unpaid":
          "Order reopened at its saved prices. Stock holds have been checked.",
        cancel: "Order cancelled. Find it in Cancelled orders or All orders.",
        "session-close": "Cash session closed.",
        "cash-movement": "Cash movement recorded.",
        refund: "Refund recorded.",
        return: "Return recorded.",
        worklist: "Review decision saved.",
        "attempt-close": "Bank payment attempt closed.",
        "job-retry": "Job queued for another attempt.",
        "device-revoke": "POS device access revoked.",
        "exception-resolve": "Exception resolved.",
      };
      setOperationStatus(
        op === "stock"
          ? ""
          : (result.replayed && !result.undo) || result.alreadyUndone
            ? "This action was already recorded."
            : messages[op] || "",
      );
      if (storageKey) sessionStorage.removeItem(storageKey);
      if (op === "sponsorship-note") {
        setReviewOrder((current) =>
          current && current.id === command.orderId
            ? { ...current, staffNotes: result.notes }
            : current,
        );
        setOperationStatus("Private staff note saved.");
        void reload();
        return true;
      }
      setOrder(null);
      setOrderCorrectionOpen(false);
      setGuidedOrder(null);
      if (op === "sponsorship-review") {
        setOperationStatus(
          "Sponsorship decision saved. The offer is queued for email delivery; the customer must confirm before payment.",
        );
        await reload();
        setReviewOrder((current) =>
          current?.id === command.orderId ? null : current,
        );
      } else {
        void reload();
      }
      if (op === "storefront-settings") router.refresh();
      return true;
    } catch (e) {
      if (optimisticBefore) {
        const before = optimisticBefore;
        setData((current: any) => ({
          ...current,
          orders: current.orders.map((o: Order) =>
            o.id === before.orderId
              ? { ...o, fulfillment: before.fulfillment }
              : o,
          ),
        }));
        const status = (e as Error & { status?: number }).status;
        if (!status || status >= 500)
          setUnconfirmedUpdate({
            orderId: before.orderId,
            command: retryCommand!,
          });
        else await reload();
      }
      setError((e as Error).message);
      return false;
    } finally {
      operationLock.current = false;
      setWorkingOrderId(null);
      setOptimisticOrderId(null);
      setBusy(false);
    }
  }
  async function prepareOfficePayway() {
    const selected = order || guidedOrder;
    if (!selected) return null;
    const id = selected.id;
    setBusy(true);
    setError("");
    try {
      const result = await api("operations", {
        op: "office-payway",
        data: { orderId: id },
      });
      setOrder((current) =>
        current && current.id === id
          ? { ...current, method: "payway" }
          : current,
      );
      setGuidedOrder((current) =>
        current && current.id === id
          ? { ...current, method: "payway" }
          : current,
      );
      await reload();
      return result.paymentUrl as string;
    } catch (e) {
      setError((e as Error).message);
      return null;
    } finally {
      setBusy(false);
    }
  }
  async function checkOfficePayment(paymentUrl: string) {
    const selected = order || guidedOrder;
    if (!selected) return;
    setBusy(true);
    setError("");
    try {
      const token = new URL(paymentUrl).hash.slice(1);
      let current: Order;
      try {
        current = await api("payments/check", {
          orderId: selected.id,
          token,
        });
      } catch (e) {
        if ((e as Error & { code?: string }).code !== "payment_pending")
          throw e;
        current = await api(`orders/${selected.id}`, undefined, {
          headers: { "x-order-token": token },
        });
      }
      setOrder((selected) =>
        selected?.id === current.id ? current : selected,
      );
      setGuidedOrder((value) => (value?.id === current.id ? current : value));
      await reload();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const orders: Order[] = (workspace.data?.orders || []).filter(
    (o: Order) =>
      (!orderSearch ||
        `${o.reference} ${o.customer?.name || ""} ${o.customer?.phone || ""} ${o.customer?.email || ""} ${o.customer?.organization || ""}`
          .toLowerCase()
          .includes(orderSearch.toLowerCase())) &&
      !o.reporting_excluded &&
      (!from ||
        new Intl.DateTimeFormat("en-CA", {
          timeZone: brand.operations.timeZone,
          year: "numeric",
          month: "2-digit",
          day: "2-digit",
        }).format(new Date(o.created_at)) >= from) &&
      (!to ||
        new Intl.DateTimeFormat("en-CA", {
          timeZone: brand.operations.timeZone,
          year: "numeric",
          month: "2-digit",
          day: "2-digit",
        }).format(new Date(o.created_at)) <= to) &&
      (channel === "all" || o.channel === channel) &&
      (localeFilter === "all" || o.locale === localeFilter),
  );
  const manager = ["admin", "manager"].includes(data?.actor.role);
  const canViewStock =
    manager || ["reader", "fulfillment"].includes(data?.actor.role);
  const canUpdateStock = (book: Product) =>
    manager && book.managed && !book.ebookOnly && !book.components.length;
  useEffect(() => {
    if (!emailTarget || !data || !currentOrders) return;
    const target = [...(data.sponsorshipOrders || []), ...data.orders].find(
      (o: Order) => o.reference === emailTarget.reference,
    );
    if (target) {
      if (
        emailTarget.sponsorship &&
        manager &&
        ["pending", "offered", "expired"].includes(target.sponsorship?.status)
      ) {
        setReviewOrder(target);
      } else {
        // Closed sponsorships are available through ordinary order details.
        if (emailTarget.sponsorship) {
          const pathname = staffSectionHref("Orders");
          const hash = `#orders/${encodeURIComponent(emailTarget.reference)}`;
          writeStaffHistory(pathname + hash, "replace");
          committedRoute.current = { pathname, hash };
          setTab("Orders");
        }
        setOrder(target);
      }
    } else {
      setError(
        "This order is unavailable or your staff account does not have permission to view it.",
      );
    }
    setEmailTarget(null);
  }, [emailTarget, data, currentOrders, manager]);
  const sponsorshipMatches: Order[] = (data?.sponsorshipOrders || []).filter(
    (o: Order) =>
      o.state !== "cancelled" &&
      `${o.customer?.name || ""} ${o.customer?.phone || ""} ${o.reference}`
        .toLowerCase()
        .includes(sponsorshipSearch.trim().toLowerCase()),
  );
  const sponsorshipSorting = useStaffListSort(
    "sponsorship requests",
    sponsorshipMatches,
    [
      {
        key: "date",
        label: "Date",
        type: "date",
        value: (o) => sortDate(o.created_at),
      },
      { key: "reference", label: "Reference", value: (o) => o.reference },
      { key: "customer", label: "Customer", value: (o) => o.customer?.name },
      {
        key: "total",
        label: "Total",
        type: "number",
        value: (o) => o.quote.total,
      },
    ],
    "date:asc",
  );
  const sponsorshipOrders = sponsorshipSorting.rows;
  const orderSortControl = (
    <StaffSort
      label="orders"
      fields={
        data?.actor.role === "reader"
          ? orderSortFields.filter((field) => field.key !== "customer")
          : orderSortFields
      }
      value={orderSort}
      onChange={changeOrderSort}
    />
  );
  const reporting = manager || data?.actor.role === "reader";
  const canFulfill =
    manager || ["fulfillment", "cashier"].includes(data?.actor.role);
  const sponsorshipLocked = !!(
    order?.sponsorship && order.sponsorship.status !== "accepted"
  );
  const canRefundCancelledSponsorship =
    order?.state === "cancelled" &&
    order.sponsorship?.status === "cancelled" &&
    !!order.sponsorship.acceptedAt &&
    isPaid(order);
  if (!data && ordersLoading)
    return (
      <main id="main" className="staff-loading">
        <img
          src={brand.logo}
          width="140"
          height="78"
          alt={brand.name.en}
        />
        <LoadingWait
          label={t("Opening your workspace…")}
          size="large"
          align="center"
        />
      </main>
    );
  if (!data)
    return (
      <main id="main" className="staff-login">
        <img
          className="login-logo"
          src={brand.logo}
          width="175"
          height="98"
          alt={brand.name.en}
        />
        <h1>{t("Staff sign in")}</h1>
        <p>{t("Sign in to open the back office or prepare the POS.")}</p>
        <StaffLanguagePicker />
        <SignInForm
          onSignedIn={async () => {
            await workspace.reload();
          }}
          onError={setError}
        />
        <p className="staff-login-note">
          {t("You stay signed in on this device for 7 days. On a shared computer, choose Sign out when you finish.")}
        </p>
        {error ? (
          <p role="alert" className="error">
            {error}
          </p>
        ) : null}
        {workspaceStatus(t("Opening your workspace…"), null)}
        <div className="staff-login-actions">
          <ForgotPassword />
          <Button asChild variant="outline">
            <a href="/pos/index.html">{t("Open POS")}</a>
          </Button>
        </div>
      </main>
    );
  const net =
    data.orderSummary?.net ??
    orders
      .filter((o) =>
        ["confirmed", "partially-refunded", "refunded"].includes(o.payment),
      )
      .reduce((n, o) => n + o.quote.total - o.refunded, 0);
  const tax =
    data.orderSummary?.tax ??
    orders
      .filter((o) =>
        ["confirmed", "partially-refunded", "refunded"].includes(o.payment),
      )
      .reduce((n, o) => n + o.quote.tax - (o.refunded_tax || 0), 0);
  const content = (
    <StaffDialogScope
      className={`staff ${menuOpen ? "is-menu-open" : ""}`}
      confirmation={confirmation}
    >
      <aside
        onKeyDown={(event) => {
          if (event.key === "Escape" && menuOpen) {
            setMenuOpen(false);
            menuToggle.current?.focus();
          }
        }}
      >
        <a className="wordmark" href="/staff">
          <img
            src={brand.inverseLogo}
            width="175"
            height="98"
            alt={brand.name.en}
          />
        </a>
        <StaffFeedbackSlot compact />
        <Button
          variant="ghost"
          ref={menuToggle}
          className="staff-menu-toggle hidden max-[1000px]:inline-flex"
          aria-expanded={menuOpen}
          aria-controls="workspace-sections workspace-actions"
          onClick={() => setMenuOpen((value) => !value)}
        >
          {menuOpen ? <X size={20} /> : <Menu size={20} />}
          {t("Menu")}
        </Button>
        <div className="workspace-identity">
          <strong>{t("Shop workspace")}</strong>
          <span>
            {data.actor.role === "admin"
              ? "Administrator"
              : data.actor.role === "manager"
                ? "Manager"
                : data.actor.role}{" "}
            access
          </span>
        </div>
        <nav
          id="workspace-sections"
          className="workspace-nav"
          aria-label={t("Workspace sections")}
        >
          {navigationGroups.map((group) => {
            const visible = group.sections.filter(canAccess);
            return visible.length ? (
              <section
                className="workspace-nav-group"
                key={group.label}
                aria-label={t(group.label)}
              >
                <h2>{t(group.label)}</h2>
                {visible.map((section) => (
                  <Button
                    variant={section === activeSection ? "default" : "ghost"}
                    key={section}
                    className={
                      section === activeSection
                        ? "selected justify-start text-left"
                        : "justify-start text-left"
                    }
                    asChild
                  >
                    <a
                      href={staffSectionHref(section)}
                      aria-current={
                        section === activeSection ? "page" : undefined
                      }
                      aria-disabled={settingsBusy || undefined}
                      onClick={async (event) => {
                        if (
                          event.button !== 0 ||
                          event.metaKey ||
                          event.ctrlKey ||
                          event.altKey ||
                          event.shiftKey
                        )
                          return;
                        event.preventDefault();
                        if (settingsBusy) return;
                        if (section !== activeSection || tab === "Tasks") {
                          if (
                            unsaved &&
                            !(await confirmation.confirm({
                              title: "Discard unsaved changes?",
                              description: `Your unsaved ${unsaved} will be lost when you switch to ${navigationLabel[section] || section}.`,
                              action: "Discard and switch",
                              destructive: true,
                            }))
                          )
                            return;
                          catalogEditorTrigger.current = null;
                          navigateSection(section);
                        }
                        setMenuOpen(false);
                        requestAnimationFrame(() =>
                          workspaceHeading.current?.focus({
                            preventScroll: true,
                          }),
                        );
                      }}
                    >
                      {(() => {
                        const Icon = sectionIcons[labels.indexOf(section)];
                        return <Icon size={19} />;
                      })()}
                      <span>{t(navigationLabel[section] || section)}</span>
                    </a>
                  </Button>
                ))}
              </section>
            ) : null;
          })}
        </nav>
        <div id="workspace-actions" className="workspace-links">
          <a className="button" href="/pos/index.html">
            <Monitor size={18} />
            {t("Open POS")}
          </a>
          <StaffLanguagePicker />
          <details
            className="workspace-account"
            onKeyDown={(event) => {
              if (event.key === "Escape" && event.currentTarget.open) {
                event.currentTarget.open = false;
                event.currentTarget.querySelector("summary")?.focus();
                event.stopPropagation();
              }
            }}
          >
            <summary>
              <UserRound size={17} />
              {t("Account")}
              <ChevronDown size={16} />
            </summary>
            <Button
              variant="ghost"
              className="workspace-password"
              onClick={() => setChangingPassword(true)}
            >
              <KeyRound size={17} />
              {t("Change password")}
            </Button>
            <Button
              variant="outline"
              disabled={settingsBusy}
              onClick={async () => {
                if (
                  tab === "Settings" &&
                  settingsDirty &&
                  !(await confirmation.confirm({
                    title: "Discard changes and sign out?",
                    description:
                      "Your unsaved settings will be lost when you sign out.",
                    action: "Discard and sign out",
                    destructive: true,
                  }))
                )
                  return;
                try {
                  const response = await fetch("/api/users/logout", {
                    method: "POST",
                  });
                  if (!response.ok && response.status !== 401)
                    throw Error(
                      "Sign out could not be confirmed. Check your connection and try again.",
                    );
                  // Remove the unsaved-settings unload guard only after logout
                  // succeeds, before starting the full account-state reset.
                  flushSync(() => {
                    setTab("Orders");
                    setSettingsDirty(false);
                  });
                  location.reload();
                } catch {
                  setError(
                    "Sign out could not be confirmed. Keep this page open to retain your work, then try again.",
                  );
                }
              }}
            >
              <LogOut size={17} />
              {t("Sign out")}
            </Button>
          </details>
        </div>
      </aside>
      <main id="main">
        <header className="workspace-head">
          <div>
            <h1 ref={workspaceHeading} tabIndex={-1}>
              {tab === "Tasks"
                ? t(taskLabels[taskQueue!])
                : t(navigationLabel[activeSection] || activeSection)}
            </h1>
            <p>
              {tab === "Tasks"
                ? t("One order at a time, with a clear next step.")
                : t(sectionHelp[activeSection] || "")}
            </p>
          </div>
          <StaffFeedbackSlot />
          <span className="workspace-role">
            <UserRound size={16} />
            {data.actor.role === "admin" ? "Admin" : data.actor.role}
          </span>
          <Button
            variant="secondary"
            className="secondary"
            disabled={tab === "Settings" && settingsBusy}
            onClick={async () => {
              if (
                tab === "Settings" &&
                settingsDirty &&
                !(await confirmation.confirm({
                  title: "Refresh saved settings?",
                  description:
                    "Refreshing may replace unsaved edits in the Settings sections that reload.",
                  action: "Refresh settings",
                }))
              )
                return;
              setManualRefresh((n) => n + 1);
              if (
                ![
                  "Customers",
                  "Analytics",
                  "Support reports",
                  "Pages",
                  "Staff",
                ].includes(tab)
              ) {
                const next = await workspace.reload();
                if (next) {
                  setError((current) => (current === error ? "" : current));
                  const lookup = (current: Order | null) =>
                    current &&
                    next.orders.find(
                      (candidate: Order) => candidate.id === current.id,
                    );
                  setOrder((current) =>
                    current?.id === order?.id
                      ? (lookup(current) ?? current)
                      : current,
                  );
                  setGuidedOrder((current) =>
                    current?.id === guidedOrder?.id
                      ? (lookup(current) ?? null)
                      : current,
                  );
                  setReviewOrder((current) =>
                    current && current.id === reviewOrder?.id
                      ? (next.sponsorshipOrders.find(
                          (candidate: Order) => candidate.id === current.id,
                        ) ?? current)
                      : current,
                  );
                }
              }
            }}
          >
            <RefreshCw size={16} />
            {t("Refresh")}
          </Button>
        </header>
        <StaffSessionRecovery
          staff={data.actor}
          onRecovered={() =>
            setError((current) => (current === SIGN_IN_REQUIRED ? "" : current))
          }
        />
        <p className="error" role="alert">
          {error}
        </p>
        {unconfirmedUpdate ? (
          <div className="staff-undo-notice" role="status">
            <span>
              The preparation update could not be confirmed. Retry the saved
              action before saving another change; Refresh can show the latest
              record.
            </span>
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => void op("fulfillment", unconfirmedUpdate.command)}
            >
              Retry saved update
            </Button>
          </div>
        ) : null}
        <StaffFeedback
          active={
            tab !== "Book Share" &&
            !error &&
            !unconfirmedUpdate &&
            Boolean(
              (busy && !(tab === "Tasks" && !guidedOrder && workingOrderId)) ||
              (!busy &&
                (visibleOperationStatus || undoAvailable || reopenAction)),
            )
          }
          activity={`${busy}:${error}:${visibleOperationStatus}:${undoAction?.actionId || ""}:${reopenAction?.orderId || ""}`}
          tone={busy ? "progress" : "success"}
          recovery={undoAvailable || reopenAction ? "undo" : undefined}
        >
          {busy ? (
            <LoadingWait
              className="status-message"
              label={
                optimisticOrderId
                  ? "Saving preparation update…"
                  : "Saving change…"
              }
            />
          ) : null}
          {visibleOperationStatus ? (
            <StatusMessage inPanel className="staff-operation-status">
              {visibleOperationStatus}
            </StatusMessage>
          ) : null}
          {undoAction && undoAvailable ? (
            <div className="staff-undo-notice">
              <span>
                {undoAction.reference} · Changed to{" "}
                {fulfillmentLabel(undoAction.after)}. Undo available until{" "}
                {new Date(undoAction.expiresAt).toLocaleTimeString([], {
                  hour: "numeric",
                  minute: "2-digit",
                })}{" "}
                if the order is unchanged.
              </span>
              <Button
                variant="outline"
                disabled={busy}
                aria-label="Undo status change"
                onClick={() => setUndoDialog(true)}
              >
                <Undo2 size={16} />
                <span className="staff-feedback-action-label">
                  Undo status change
                </span>
                <span className="staff-feedback-short-label" aria-hidden="true">
                  Undo
                </span>
              </Button>
            </div>
          ) : null}
          {reopenAction ? (
            <div className="staff-undo-notice">
              <span>{reopenAction.reference} · Order cancelled.</span>
              <Button
                variant="outline"
                disabled={busy}
                aria-label="Undo cancellation"
                onClick={() => setReopenDialog(true)}
              >
                <span className="staff-feedback-action-label">
                  Undo cancellation
                </span>
                <span className="staff-feedback-short-label" aria-hidden="true">
                  Undo cancel
                </span>
              </Button>
            </div>
          ) : null}
        </StaffFeedback>
        {undoAction && undoDialog ? (
          <FulfillmentUndoDialog
            action={undoAction}
            busy={busy}
            error={error}
            onClose={() => setUndoDialog(false)}
            onUndo={(d) => op("fulfillment-undo", d)}
          />
        ) : null}
        {reopenAction && reopenDialog ? (
          <ReopenUnpaidDialog
            {...reopenAction}
            busy={busy}
            error={error}
            onClose={() => setReopenDialog(false)}
            onReopen={(d) => op("reopen-unpaid", d)}
          />
        ) : null}
        {sectionRestricted ? (
          <EmptyState
            title="This section needs a different staff role"
            description="Ask an administrator for the appropriate staff access."
          />
        ) : null}
        {tab === "Dashboard" ? (
          <StaffDashboard
            role={data.actor.role}
            refreshToken={backgroundRefresh}
            counts={
              data.taskCounts || {
                process: 0,
                ship: 0,
                pickup: 0,
                unpaidPickup: 0,
                payment: 0,
                delivery: 0,
                exceptions: 0,
              }
            }
            sponsorships={
              (data.sponsorshipOrders || []).filter(
                (o: Order) =>
                  o.state !== "cancelled" &&
                  (o.sponsorship?.status === "pending" ||
                    o.sponsorship?.status === "expired" ||
                    (o.sponsorship?.status === "offered" &&
                      Date.parse(o.sponsorship.expiresAt || "") <= Date.now())),
              ).length
            }
            lowStock={
              data.products.filter(
                (p: Product) => stockAlert(p, lowStockThreshold) !== null,
              ).length
            }
            syncIssues={
              data.worklist.filter((w: any) => !w.resolved).length +
              (data.attempts || []).filter((a: any) => a.state === "pending")
                .length +
              data.jobs.filter((j: any) => j.state === "failed").length
            }
            manager={manager}
            canWork={canFulfill}
            pending={ordersLoading}
            ready={currentOrders}
            readError={workspace.error}
            onRetry={workspace.reload}
            onTask={openTask}
            onSection={openHomeSection}
            onNewBook={() => {
              openNewBook("wizard");
            }}
          />
        ) : null}
        {tab === "Tasks" && taskQueue ? (
          <>
            {guidedOrder && !currentOrders ? (
              <section className="order-preparation">
                <Button variant="ghost" onClick={() => setGuidedOrder(null)}>
                  <ArrowLeft size={16} /> Back to work queue
                </Button>
                {workspaceStatus(
                  "Loading order details…",
                  <OrderQueueSkeleton prepare />,
                )}
              </section>
            ) : guidedOrder ? (
              <OrderPreparation
                key={`${guidedOrder.id}:${guidedOrder.payment}:${guidedOrder.fulfillment}`}
                order={guidedOrder}
                canFulfill={canFulfill}
                busy={busy}
                error={error}
                corrections={
                  <OrderCancellation
                    order={guidedOrder}
                    manager={manager}
                    busy={busy}
                    error={error}
                    onCancel={() => op("cancel", { orderId: guidedOrder.id })}
                    onRefund={() => openCorrections(guidedOrder)}
                  />
                }
                onBack={() => setGuidedOrder(null)}
                onShip={() =>
                  op("fulfillment", {
                    orderId: guidedOrder.id,
                    state: "dispatched",
                  })
                }
              >
                <OrderWorkflow
                  order={guidedOrder}
                  manager={manager}
                  canFulfill={canFulfill}
                  busy={busy}
                  sessions={data.sessions || []}
                  rate={data.policy?.rate ?? brand.operations.defaultCashRate}
                  defaultChangeCurrency={data.policy?.changeCurrency ?? "USD"}
                  tillManagementEnabled={
                    data.policy?.tillManagementEnabled === true
                  }
                  onOperation={op}
                  paymentOptions={data.paymentOptions}
                  onCheckPayment={checkOfficePayment}
                  onPreparePayway={prepareOfficePayway}
                />
                <Button
                  variant="outline"
                  disabled={busy}
                  onClick={() => setOrder(guidedOrder)}
                >
                  Full order details & corrections
                </Button>
              </OrderPreparation>
            ) : (
              <GuidedOrders
                sortControl={orderSortControl}
                queue={taskQueue}
                orders={orders}
                total={data.orderSummary?.count || 0}
                offset={orderOffset}
                search={orderSearch}
                canSearchCustomers={
                  manager || data.actor.role === "fulfillment"
                }
                canPrepare={canFulfill}
                busy={Boolean(workingOrderId)}
                pendingOrderId={
                  workingOrderId || unconfirmedUpdate?.orderId || null
                }
                onView={setOrder}
                error={error}
                onHandover={(o, state) =>
                  op("fulfillment", { orderId: o.id, state })
                }
                onPrepare={(o, state) => {
                  void op("fulfillment", { orderId: o.id, state });
                }}
                onSearch={(value) => {
                  setOrderSearch(value);
                  setOrderOffset(0);
                }}
                loading={ordersLoading}
                ready={currentOrders}
                readError={workspace.error}
                onRetry={workspace.reload}
                onOffset={setOrderOffset}
                onBack={() => navigateSection("Dashboard")}
                onOpen={setGuidedOrder}
              />
            )}
          </>
        ) : null}
        {tab === "Analytics" ? (
          reporting ? (
            <AnalyticsDashboard
              manager={manager}
              refreshToken={backgroundRefresh}
            />
          ) : (
            <EmptyState
              title="Analytics needs reporting access"
              description="Ask an administrator for the appropriate staff role."
            />
          )
        ) : null}
        {tab === "Resellers" ? (
          <Resellers
            key={data.actor.id}
            actor={data.actor}
            products={data.products}
            tax={taxPolicyFrom(data.tax)}
            khmerSearchEnabled={
              data.storefront?.khmerSearchEnabled ??
              defaultStorefrontSettings.khmerSearchEnabled
            }
            khmerSearchWords={data.khmerSearchWords}
            refreshToken={backgroundRefresh}
            onStockChange={reload}
          />
        ) : null}
        {tab === "Book Share" ? (
          <BookShare
            key={data.actor.id}
            guided={guidedShare}
            onBack={() => navigateSection("Dashboard")}
            actor={data.actor}
            products={data.products}
            khmerSearchEnabled={
              data.storefront?.khmerSearchEnabled ??
              defaultStorefrontSettings.khmerSearchEnabled
            }
            khmerSearchWords={data.khmerSearchWords}
            refreshToken={backgroundRefresh}
            onStockChange={reload}
          />
        ) : null}
        {tab === "Customers" ? (
          <CustomerDirectory
            manager={manager}
            onOpenOrder={setOrder}
            onDirtyChange={setCustomerDirty}
            refreshToken={backgroundRefresh}
          />
        ) : null}
        {["Orders", "Reports"].includes(tab) ? (
          <div className="staff-filters">
            <FormLabel className="staff-order-search">
              <span className="ui-field-heading">Search orders</span>
              <InputGroup>
                <InputGroupAddon aria-hidden="true">
                  <Search size={18} />
                </InputGroupAddon>
                <InputGroupInput
                  placeholder="Search order or customer contact"
                  aria-label="Search orders"
                  value={orderSearch}
                  maxLength={200}
                  onChange={(e) => {
                    setOrderOffset(0);
                    setOrderSearch(e.target.value);
                  }}
                />
              </InputGroup>
            </FormLabel>
            <div
              className="staff-date-presets"
              role="group"
              aria-label="Order date range"
            >
              <Button
                variant="outline"
                className="py-2 aria-pressed:border-[#215c38] aria-pressed:bg-[#edf4ef] aria-pressed:text-[#215c38]"
                aria-pressed={
                  from === defaultAnalyticsFilters().from &&
                  to === defaultAnalyticsFilters().to
                }
                onClick={() => {
                  const dates = defaultAnalyticsFilters();
                  setFrom(dates.from);
                  setTo(dates.to);
                  setOrderOffset(0);
                }}
              >
                Past 30 days
              </Button>
              <Button
                variant="outline"
                className="py-2 aria-pressed:border-[#215c38] aria-pressed:bg-[#edf4ef] aria-pressed:text-[#215c38]"
                aria-pressed={!from && !to}
                onClick={() => {
                  setFrom("");
                  setTo("");
                  setOrderOffset(0);
                }}
              >
                All dates
              </Button>
            </div>
            <Button
              type="button"
              variant="outline"
              className="staff-filter-toggle hidden py-2 max-[701px]:inline-flex"
              aria-expanded={showFilters}
              aria-controls="order-filter-controls"
              onClick={() => setShowFilters((open) => !open)}
            >
              Filters
              {from ||
              to ||
              [
                channel,
                localeFilter,
                paymentFilter,
                fulfillmentFilter,
                methodFilter,
                scopeFilter,
              ].some((value) => value !== "all")
                ? " · applied"
                : ""}
            </Button>
            <Button
              type="button"
              variant="outline"
              className="py-2"
              onClick={clearOrderFilters}
            >
              Clear filters
            </Button>
            <p className="staff-filter-period">
              {from || to
                ? `${from || "Beginning"} – ${to || "Today"}`
                : "All dates"}{" "}
              · {brand.site.copy.businessTime}
            </p>
            <div
              id="order-filter-controls"
              className={`staff-filter-controls ${showFilters ? "is-open" : ""}`}
            >
              <FormLabel>
                From
                <DateField
                  label="From"
                  className="h-11 py-2"
                  value={from}
                  onChange={(value) => {
                    setOrderOffset(0);
                    setFrom(value);
                  }}
                />
              </FormLabel>
              <FormLabel>
                To
                <DateField
                  label="To"
                  className="h-11 py-2"
                  value={to}
                  onChange={(value) => {
                    setOrderOffset(0);
                    setTo(value);
                  }}
                />
              </FormLabel>
              <FormLabel>
                Shop language
                <SelectField
                  aria-label="Shop language"
                  value={localeFilter}
                  onValueChange={(value) => {
                    setOrderOffset(0);
                    setLocaleFilter(value);
                  }}
                >
                  <option value="all">Both languages</option>
                  <option value="en">English</option>
                  <option value="km">Khmer</option>
                </SelectField>
              </FormLabel>
              <FormLabel>
                Channel
                <SelectField
                  aria-label="Channel"
                  value={channel}
                  onValueChange={(value) => {
                    setOrderOffset(0);
                    setChannel(value);
                  }}
                >
                  <option value="all">All channels</option>
                  <option value="web">Web</option>
                  <option value="pos">POS</option>
                </SelectField>
              </FormLabel>
              <FormLabel>
                {t("Payment status")}
                <SelectField
                  aria-label={t("Payment status")}
                  value={paymentFilter}
                  onValueChange={(v) => {
                    setOrderOffset(0);
                    setPaymentFilter(v);
                  }}
                >
                  <option value="all">{t("All payments")}</option>
                  {[
                    "unpaid",
                    "pending",
                    "confirmed",
                    "partially-refunded",
                    "refunded",
                  ].map((v) => (
                    <option key={v} value={v}>
                      {t(paymentLabel(v))}
                    </option>
                  ))}
                </SelectField>
              </FormLabel>
              <FormLabel>
                {t("Fulfillment status")}
                <SelectField
                  aria-label={t("Fulfillment status")}
                  value={fulfillmentFilter}
                  onValueChange={(v) => {
                    setOrderOffset(0);
                    setFulfillmentFilter(v);
                  }}
                >
                  <option value="all">{t("All fulfillment")}</option>
                  {[
                    "unfulfilled",
                    "preparing",
                    "ready",
                    "dispatched",
                    "collected",
                    "delivered",
                  ].map((v) => (
                    <option key={v} value={v}>
                      {t(fulfillmentLabel(v))}
                    </option>
                  ))}
                </SelectField>
              </FormLabel>
              <FormLabel>
                Delivery method
                <SelectField
                  aria-label="Delivery method"
                  value={methodFilter}
                  onValueChange={(v) => {
                    setOrderOffset(0);
                    setMethodFilter(v);
                  }}
                >
                  <option value="all">Pickup & delivery</option>
                  <option value="pickup">Pickup</option>
                  <option value="delivery">Delivery</option>
                </SelectField>
              </FormLabel>
              <FormLabel>
                Order scope
                <SelectField
                  aria-label="Order scope"
                  value={scopeFilter}
                  onValueChange={(v) => {
                    setOrderOffset(0);
                    setScopeFilter(v);
                  }}
                >
                  <option value="all">All orders (including cancelled)</option>
                  <option value="current">Current orders</option>
                  <option value="historical">Historical orders</option>
                  <option value="cancelled">Cancelled orders</option>
                  <option value="exceptions">Exceptions</option>
                </SelectField>
              </FormLabel>
            </div>
          </div>
        ) : null}
        {tab === "Sponsorship" && manager ? (
          <section className="guided-orders">
            <Button
              variant="ghost"
              disabled={busy}
              onClick={() =>
                reviewOrder
                  ? setReviewOrder(null)
                  : navigateSection("Dashboard")
              }
            >
              <ArrowLeft size={16} />
              {reviewOrder ? "Back to requests" : "Back to dashboard"}
            </Button>
            {reviewOrder ? (
              <SponsorshipReview
                key={reviewOrder.id + ":" + reviewOrder.sponsorship!.version}
                order={reviewOrder}
                products={data.products}
                busy={busy}
                onReview={(d) => op("sponsorship-review", d)}
                onAddNote={(d) => op("sponsorship-note", d)}
                onEmailPreviewLoaded={emailPreviewLoaded}
              />
            ) : (
              <>
                <div className="home-section-heading">
                  <div>
                    <h2>Choose a sponsorship request</h2>
                    <p>
                      Review one request, decide the contribution, then send the
                      offer.
                    </p>
                  </div>
                  <strong aria-live="polite">
                    {currentOrders ? (
                      <>
                        {sponsorshipOrders.length}{" "}
                        {sponsorshipSearch ? "matching" : "waiting"}
                      </>
                    ) : null}
                  </strong>
                </div>
                <OrderQueueSearch
                  id="sponsorship-customer-search"
                  value={sponsorshipSearch}
                  onChange={setSponsorshipSearch}
                />
                {sponsorshipSorting.control}
                {workspaceStatus(
                  "Loading sponsorship requests…",
                  <OrderQueueSkeleton prepare />,
                )}
                {currentOrders ? (
                  <div className="guided-order-list">
                    {sponsorshipOrders.map((o: Order) => (
                      <OrderQueueCard
                        key={o.id}
                        order={o}
                        disabled={busy}
                        onView={setOrder}
                        sponsorshipReview
                        hasOutOfStockBooks={o.quote.lines.some((line) => {
                          const p = data.products.find(
                            (p: Product) => p.id === line.productId,
                          );
                          return p
                            ? outOfStock({
                                ...p,
                                ...p.localePolicies?.[o.locale],
                              })
                            : false;
                        })}
                        status={
                          o.sponsorship?.status === "offered"
                            ? "Offer sent · awaiting confirmation"
                            : o.sponsorship?.status === "expired"
                              ? "Offer expired · needs a new decision"
                              : "Needs a decision"
                        }
                        primaryAction={
                          <Button
                            variant="default"
                            disabled={busy}
                            onClick={() => setReviewOrder(o)}
                          >
                            Review sponsorship
                          </Button>
                        }
                      />
                    ))}
                  </div>
                ) : null}
                {currentOrders && !sponsorshipOrders.length ? (
                  <EmptyState
                    title={
                      sponsorshipSearch
                        ? "No matching requests"
                        : "No sponsorship requests waiting"
                    }
                    description={
                      sponsorshipSearch
                        ? "Try another name, phone or order number, or clear the search."
                        : "New requests will appear here when readers submit them."
                    }
                  />
                ) : null}
              </>
            )}
          </section>
        ) : null}
        {tab === "Orders" || tab === "Reports" ? (
          <div className="staff-sort-toolbar">{orderSortControl}</div>
        ) : null}
        {tab === "Orders" ? (
          <>
            <div
              className="staff-queue-actions"
              aria-label="Order history views"
            >
              {[
                ["current", "Current orders"],
                ["cancelled", "Cancelled orders"],
                ["all", "All orders"],
              ].map(([value, label]) => (
                <Button
                  key={value}
                  variant={scopeFilter === value ? "secondary" : "outline"}
                  aria-pressed={scopeFilter === value}
                  onClick={() => {
                    setScopeFilter(value);
                    setOrderOffset(0);
                  }}
                >
                  {label}
                </Button>
              ))}
            </div>
            <p className="muted">
              {scopeFilter === "current"
                ? "Current orders exclude cancelled orders and imported history. Search All orders to find either."
                : scopeFilter === "cancelled"
                  ? "Cancelled orders are retained here. Search by order number or customer; use All dates for older orders."
                  : "Use the filters to narrow this order history."}
            </p>
            <div className="staff-queue-actions" aria-label="Order work queues">
              {[
                [
                  "Paid to prepare",
                  "prepare",
                  "confirmed",
                  "unfulfilled",
                  "current",
                ],
                ["Awaiting payment", "unpaid", "unpaid", "all", "current"],
                ["In preparation", "preparing", "all", "preparing", "current"],
                ["Ready for pickup", "ready", "all", "ready", "current"],
                [
                  "Out for delivery",
                  "dispatched",
                  "all",
                  "dispatched",
                  "current",
                ],
                ["Exceptions", "exceptions", "all", "all", "exceptions"],
              ].map(([label, count, payment, fulfillment, scope]) => (
                <Button
                  key={count}
                  variant="outline"
                  type="button"
                  onClick={() => {
                    clearOrderFilters();
                    setPaymentFilter(payment);
                    setFulfillmentFilter(fulfillment);
                    setScopeFilter(scope);
                  }}
                >
                  {label} ({data.orderQueues?.[count] ?? 0})
                </Button>
              ))}
            </div>
            {workspaceStatus(
              "Loading orders…",
              <>
                <div className="staff-summary">
                  {[
                    "Orders in view",
                    "Paid net sales",
                    "Payment / stock exceptions",
                  ].map((label) => (
                    <div key={label}>
                      <span>{label}</span>
                      <strong>
                        <SkeletonText>000</SkeletonText>
                      </strong>
                    </div>
                  ))}
                </div>
                <OrderQueueSkeleton prepare />
              </>,
            )}
            {currentOrders ? (
              <>
                <div className="staff-summary">
                  <div>
                    <span>Orders in view</span>
                    <strong>{data.orderSummary?.count ?? orders.length}</strong>
                  </div>
                  <div>
                    <span>Paid net sales</span>
                    <strong>{formatMoney(net)}</strong>
                  </div>
                  <div>
                    <span>Payment / stock exceptions</span>
                    <strong>
                      {data.orderSummary?.exceptions ??
                        orders.filter((o) => o.exception).length}
                    </strong>
                  </div>
                </div>
                <div
                  className="guided-order-list"
                  role="region"
                  aria-label="Orders"
                >
                  {!orders.length ? (
                    <EmptyState
                      title="No orders in this view"
                      description="New orders will appear here. Try clearing the filters if you expected a match."
                    />
                  ) : null}
                  {orders.map((o) => (
                    <OrderQueueCard
                      key={o.id}
                      order={o}
                      referenceLink
                      disabled={workingOrderId === o.id}
                      onView={setOrder}
                      status={
                        o.sponsorship && o.sponsorship.status !== "accepted"
                          ? `Sponsorship: ${o.sponsorship.status}`
                          : staffOrderStatus(o, t)
                      }
                      primaryAction={
                        <Button
                          variant="default"
                          disabled={workingOrderId === o.id}
                          onClick={() => {
                            if (
                              manager &&
                              o.sponsorship &&
                              ["pending", "offered", "expired"].includes(
                                o.sponsorship.status,
                              )
                            ) {
                              navigateSection("Sponsorship");
                              setReviewOrder(o);
                            } else setOrder(o);
                          }}
                        >
                          {t(orderNextStep(o))}
                        </Button>
                      }
                    />
                  ))}
                </div>
                <nav className="staff-pagination" aria-label="Order pages">
                  <Button
                    variant="outline"
                    disabled={!orderOffset}
                    onClick={() =>
                      setOrderOffset(Math.max(0, orderOffset - 50))
                    }
                  >
                    Previous orders
                  </Button>
                  <span>
                    Showing {orders.length ? orderOffset + 1 : 0}–
                    {orderOffset + orders.length} of{" "}
                    {data.orderSummary?.count ?? orders.length}
                  </span>
                  <Button
                    variant="outline"
                    disabled={
                      orderOffset + 50 >=
                      (data.orderSummary?.count ?? orders.length)
                    }
                    onClick={() => setOrderOffset(orderOffset + 50)}
                  >
                    Next orders
                  </Button>
                </nav>
              </>
            ) : null}
          </>
        ) : null}
        {tab === "Catalog" ? (
          product ? (
            <BookEditor
              key={product.id}
              product={product}
              tax={taxPolicyFrom(data.tax)}
              isNew={isNewBook}
              storefrontLocales={data.storefrontBookLocales ?? []}
              mockupTemplates={data.mockupTemplates ?? []}
              initialMode={entryMode}
              close={closeBook}
              onDirtyChange={setBookDirty}
              save={async (p, initialStock, stockReason) => {
                await api("operations", {
                  op: "product",
                  data: {
                    product: p,
                    initialStock,
                    stockReason,
                    create: isNewBook,
                  },
                });
                void reload();
                closeBook();
                setCatalogStatus(
                  p.active
                    ? isNewBook
                      ? "Book added to the catalog."
                      : "Book changes saved."
                    : "Book draft saved. It is hidden from the shops and POS.",
                );
              }}
            />
          ) : (
            <div className="staff-catalog">
              <div className="catalog-toolbar">
                <InputGroup className="catalog-search">
                  <InputGroupAddon aria-hidden="true">
                    <Search size={18} />
                  </InputGroupAddon>
                  <InputGroupInput
                    ref={catalogSearchInput}
                    type="search"
                    aria-label="Search catalog"
                    placeholder="Search title or SKU"
                    value={catalogSearch}
                    onChange={(e) => setCatalogSearch(e.target.value)}
                    onKeyDown={(e) => {
                      if (
                        e.key === "Escape" &&
                        catalogSearch &&
                        !e.nativeEvent.isComposing
                      ) {
                        e.preventDefault();
                        clearCatalogSearch();
                      }
                    }}
                  />
                  {catalogSearch ? (
                    <InputGroupAddon align="inline-end" className="pr-0">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="gap-1 text-sm"
                        aria-label="Clear search"
                        onClick={clearCatalogSearch}
                      >
                        <X aria-hidden="true" />
                        Clear
                      </Button>
                    </InputGroupAddon>
                  ) : null}
                </InputGroup>
                {manager ? (
                  <div className="catalog-tools">
                    <Button
                      id="catalog-new-book"
                      variant="default"
                      className="bg-[#202622] text-white hover:bg-[#343c37]"
                      onClick={() => {
                        catalogEditorTrigger.current = "catalog-new-book";
                        openNewBook("wizard");
                      }}
                    >
                      <BookPlus aria-hidden="true" />
                      New book
                    </Button>
                    <Button
                      id="catalog-regular-editor"
                      variant="outline"
                      className="py-2"
                      onClick={() => {
                        catalogEditorTrigger.current = "catalog-regular-editor";
                        openNewBook("regular");
                      }}
                    >
                      Use regular editor
                    </Button>
                  </div>
                ) : null}
              </div>
              <div className="catalog-stock-tools">
                {catalogSorting.control}
                <SelectField
                  aria-label="Stock status"
                  value={stockFilter}
                  onValueChange={setStockFilter}
                >
                  <option value="all">All stock</option>
                  <option value="out">Out of stock</option>
                  <option value="low">
                    Low stock ({lowStockThreshold} or fewer available)
                  </option>
                  <option value="shortage">Stock shortages</option>
                </SelectField>
                <div className="catalog-threshold">
                  <span>
                    Low-stock alerts use available copies after reservations.
                  </span>
                  {manager ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="px-2 text-[13px] text-foreground underline underline-offset-4"
                      onClick={() => navigateSection("Settings")}
                    >
                      Change threshold
                    </Button>
                  ) : null}
                </div>
                <Button
                  variant="outline"
                  type="button"
                  className="catalog-export"
                  disabled={!currentOrders}
                  onClick={() => {
                    const content = csv([
                      [
                        "sku",
                        "title",
                        "on_hand",
                        "reserved",
                        "available",
                        "tracking",
                      ],
                      ...catalogMatches.map((p: Product) => {
                        const s = data.stock.find(
                          (s: any) => s.product_id === p.id,
                        );
                        return [
                          p.sku,
                          titleOf(p, "en"),
                          s?.on_hand ?? 0,
                          s?.reserved ?? 0,
                          p.available ?? 0,
                          p.ebookOnly
                            ? "ebook-only"
                            : p.components.length
                              ? "bundle-components"
                              : p.managed
                                ? "tracked"
                                : "unmanaged",
                        ];
                      }),
                    ]);
                    const a = document.createElement("a");
                    a.href = URL.createObjectURL(
                      new Blob([content], {
                        type: "text/csv;charset=utf-8",
                      }),
                    );
                    a.download = brandFilename("stock.csv");
                    a.click();
                    URL.revokeObjectURL(a.href);
                  }}
                >
                  <Download aria-hidden="true" />
                  Export stock CSV
                </Button>
              </div>
              {workspaceStatus(
                "Loading catalog…",
                <SkeletonDataTable
                  label="Catalog"
                  columns={[
                    "Book",
                    "SKU",
                    "Web price",
                    "POS price",
                    "On hand",
                    "Reserved",
                    "Available",
                    ...(canViewStock ? ["Actions"] : []),
                  ].map((heading) => [heading, "Example"] as const)}
                />,
              )}
              {currentOrders ? (
                <TableRegion label={tab} empty={!catalogMatches.length}>
                  <table>
                    <thead>
                      <tr>
                        {catalogSorting.header("title", "Book")}
                        {catalogSorting.header("sku", "SKU")}
                        {catalogSorting.header("price", "Web price")}
                        {catalogSorting.header("posPrice", "POS price")}
                        {catalogSorting.header("onHand", "On hand")}
                        {catalogSorting.header("reserved", "Reserved")}
                        {catalogSorting.header("available", "Available")}
                        {canViewStock ? <th>Actions</th> : null}
                      </tr>
                    </thead>
                    <tbody>
                      {!catalogMatches.length ? (
                        <tr>
                          <td colSpan={canViewStock ? 8 : 7}>
                            <EmptyState
                              title="No books in this view"
                              description="Try a different title, author, SKU or barcode, or clear the filters."
                            >
                              <Button
                                variant="outline"
                                type="button"
                                onClick={() => {
                                  clearCatalogSearch();
                                  setStockFilter("all");
                                }}
                              >
                                Clear filters
                              </Button>
                            </EmptyState>
                          </td>
                        </tr>
                      ) : null}
                      {catalogMatches.map((p: Product) => {
                        const bookTitle = titleOf(p, "en");
                        const titleButtonId = `catalog-book-${p.id}`;
                        const updatesStock = canUpdateStock(p);
                        const stockState = stockAlert(p, lowStockThreshold);
                        const s =
                          data.stock.find((s: any) => s.product_id === p.id) ||
                          {};
                        return (
                          <tr
                            key={p.id}
                            data-stock-alert={stockState || undefined}
                            data-editable={manager || undefined}
                            onClick={
                              manager
                                ? (event) => {
                                    if (
                                      !(event.target instanceof Element) ||
                                      event.target.closest("button, a") ||
                                      window.getSelection()?.type === "Range"
                                    )
                                      return;
                                    openBook(p, titleButtonId);
                                  }
                                : undefined
                            }
                          >
                            <td className="catalog-book-cell">
                              {manager ? (
                                <button
                                  id={titleButtonId}
                                  type="button"
                                  className="catalog-book-title"
                                  onClick={() => openBook(p, titleButtonId)}
                                >
                                  {bookTitle}
                                </button>
                              ) : (
                                <span className="catalog-book-title">
                                  {bookTitle}
                                </span>
                              )}
                              {p.title.km && p.title.km !== bookTitle ? (
                                <small lang="km">{p.title.km}</small>
                              ) : null}
                              <small>
                                {p.active ? "Published" : "Draft"} ·{" "}
                                {p.ebookOnly ? "eBook only · " : ""}
                                {p.visible
                                  .map((l) =>
                                    l === "en" ? "English shop" : "Khmer shop",
                                  )
                                  .join(" / ") || "No public shop"}
                              </small>
                              {stockState ? (
                                <span
                                  className={`stock-flag stock-flag-${stockState}`}
                                >
                                  <TriangleAlert size={14} aria-hidden />
                                  {stockState === "out"
                                    ? "Out of stock"
                                    : "Low stock"}
                                </span>
                              ) : null}
                            </td>
                            <td>{p.sku}</td>
                            <td>{formatMoney(p.price)}</td>
                            <td>{formatMoney(p.posPrice ?? p.price)}</td>
                            <td>
                              {p.ebookOnly
                                ? "Digital only"
                                : p.components.length
                                  ? "Component stock"
                                  : p.managed
                                    ? s.on_hand
                                    : "Unmanaged"}
                            </td>
                            <td>
                              {p.ebookOnly || p.components.length
                                ? "—"
                                : s.reserved}
                            </td>
                            <td>
                              {p.ebookOnly
                                ? "—"
                                : p.components.length || p.managed
                                  ? p.available
                                  : "Unmanaged"}
                            </td>
                            {canViewStock ? (
                              <td>
                                <div className="catalog-row-actions">
                                  {manager ? (
                                    <Button
                                      id={`catalog-edit-${p.id}`}
                                      type="button"
                                      variant="outline"
                                      size="sm"
                                      className="gap-1.5 whitespace-nowrap text-[13px]"
                                      onClick={(e) =>
                                        openBook(p, e.currentTarget.id)
                                      }
                                    >
                                      <Pencil aria-hidden="true" />
                                      Edit
                                    </Button>
                                  ) : null}
                                  <Button
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    className="gap-1.5 whitespace-nowrap text-[13px]"
                                    onClick={() => {
                                      setCatalogStatus("");
                                      setError("");
                                      setStockProduct(p);
                                    }}
                                  >
                                    {updatesStock ? (
                                      <PackagePlus aria-hidden="true" />
                                    ) : (
                                      <RotateCcwClock aria-hidden="true" />
                                    )}
                                    {updatesStock
                                      ? "Update stock"
                                      : "Stock history"}
                                  </Button>
                                </div>
                              </td>
                            ) : null}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </TableRegion>
              ) : null}
            </div>
          )
        ) : null}
        {tab === "Cash sessions"
          ? workspaceStatus(
              "Loading cash sessions…",
              <SkeletonDataTable
                label="Cash sessions"
                columns={["Session", "Status", "Cash totals"].map(
                  (heading) => [heading, "Example"] as const,
                )}
              />,
            )
          : null}
        {tab === "Cash sessions" && currentOrders ? (
          <>
            {!data.sessions.length ? (
              <EmptyState
                title="No cash sessions yet"
                description={
                  data.policy?.tillManagementEnabled
                    ? "Open a session on the till before collecting cash."
                    : "Till management is off. Cash sales do not need a session. You can enable it in Settings."
                }
              >
                <a className="button" href="/pos/index.html">
                  {t("Open POS")}
                </a>
              </EmptyState>
            ) : null}
            {sessionSorting.control}
            {sessionSorting.rows.map((s: any) => (
              <section className="staff-card staff-cash-session" key={s.id}>
                <div className="staff-record-header">
                  <div>
                    <h2>Session {s.id.slice(0, 8)}</h2>
                    <p className="staff-record-meta">
                      Opened {new Date(s.created_at).toLocaleString()}
                    </p>
                  </div>
                  <span className="staff-record-state">
                    {s.closed_at ? "Closed" : "Open"}
                  </span>
                </div>
                <dl className="staff-cash-balances">
                  <div>
                    <dt>Opening cash</dt>
                    <dd>
                      {formatMoney(s.opening.USD)} +{" "}
                      {formatMoney(s.opening.KHR, "KHR")}
                    </dd>
                  </div>
                  <div>
                    <dt>Current expected cash:</dt>
                    <dd>
                      {formatMoney(s.expected?.USD ?? s.opening.USD)} +{" "}
                      {formatMoney(s.expected?.KHR ?? s.opening.KHR, "KHR")}
                    </dd>
                  </div>
                  {s.closed_at ? (
                    <>
                      <div>
                        <dt>Expected at closing</dt>
                        <dd>
                          {formatMoney(s.closing.expected.USD)} +{" "}
                          {formatMoney(s.closing.expected.KHR, "KHR")}
                        </dd>
                      </div>
                      <div>
                        <dt>Closing variance</dt>
                        <dd>
                          {formatMoney(s.variance.USD)} +{" "}
                          {formatMoney(s.variance.KHR, "KHR")}
                        </dd>
                      </div>
                    </>
                  ) : null}
                </dl>
                <p>
                  Expected cash includes synchronized sales, change, refunds and
                  cash in/out.
                </p>
                {s.closed_at &&
                (s.lateDifference?.USD || s.lateDifference?.KHR) ? (
                  <p className="error">
                    Cash received after closing:{" "}
                    {formatMoney(s.lateDifference.USD)} +{" "}
                    {formatMoney(s.lateDifference.KHR, "KHR")}. The original
                    closing count is preserved; reconcile the late sale in
                    Exceptions.
                  </p>
                ) : null}
                {s.movements?.length ? (
                  <details>
                    <summary>Cash movements ({s.movements.length})</summary>
                    <ul>
                      {s.movements.map((m: any) => (
                        <li key={m.id}>
                          {new Date(m.created_at).toLocaleString()} ·{" "}
                          {formatMoney(m.amount, m.currency)} · {m.reason}
                        </li>
                      ))}
                    </ul>
                  </details>
                ) : null}
                {!s.closed_at ? (
                  <>
                    <Form
                      className="staff-cash-form"
                      onSubmit={(e) => {
                        e.preventDefault();
                        const f = new FormData(e.currentTarget);
                        try {
                          void op("session-close", {
                            id: s.id,
                            counted: {
                              USD: parseMoney(String(f.get("USD"))),
                              KHR: parseMoney(String(f.get("KHR")), "KHR"),
                            },
                            reason: f.get("reason"),
                          });
                        } catch (e) {
                          setError((e as Error).message);
                        }
                      }}
                    >
                      <h3>Close and reconcile</h3>
                      <p>
                        Synchronize every sale on this till before counting and
                        closing.
                      </p>
                      <div className="inline-fields">
                        <FormLabel>
                          Counted USD
                          <Input name="USD" inputMode="decimal" required />
                        </FormLabel>
                        <FormLabel>
                          Counted KHR
                          <Input name="KHR" inputMode="numeric" required />
                        </FormLabel>
                        <FormLabel>
                          Variance reason
                          <Input name="reason" />
                        </FormLabel>
                      </div>
                      <Button
                        variant="default"
                        className="button"
                        disabled={busy}
                      >
                        Close & reconcile
                      </Button>
                    </Form>
                    <Form
                      className="staff-cash-form"
                      onSubmit={(e) => {
                        e.preventDefault();
                        const f = new FormData(e.currentTarget);
                        const currency = String(f.get("currency")) as
                          "USD" | "KHR";
                        try {
                          void op("cash-movement", {
                            id: crypto.randomUUID(),
                            sessionId: s.id,
                            currency,
                            amount:
                              parseMoney(String(f.get("amount")), currency) *
                              (f.get("direction") === "out" ? -1 : 1),
                            reason: f.get("reason"),
                          });
                        } catch (e) {
                          setError((e as Error).message);
                        }
                      }}
                    >
                      <h3>Record cash in or out</h3>
                      <div className="inline-fields">
                        <FormLabel>
                          Cash in / out
                          <SelectField
                            aria-label="Cash in / out"
                            name="direction"
                          >
                            <option value="in">Paid in</option>
                            <option value="out">Paid out</option>
                          </SelectField>
                        </FormLabel>
                        <FormLabel>
                          Currency
                          <SelectField aria-label="Currency" name="currency">
                            <option>USD</option>
                            <option>KHR</option>
                          </SelectField>
                        </FormLabel>
                        <FormLabel>
                          Amount
                          <Input name="amount" inputMode="decimal" required />
                        </FormLabel>
                        <FormLabel>
                          Reason
                          <Input name="reason" required />
                        </FormLabel>
                      </div>
                      <Button
                        variant="secondary"
                        className="secondary"
                        disabled={busy}
                      >
                        Record movement
                      </Button>
                    </Form>
                  </>
                ) : null}
              </section>
            ))}
          </>
        ) : null}
        {tab === "Pages" && manager ? <StaffPages /> : null}
        {tab === "Staff" && data.actor.role === "admin" ? (
          <StaffAccounts me={String(data.actor.id)} />
        ) : null}
        {changingPassword ? (
          <ChangePassword onClose={() => setChangingPassword(false)} />
        ) : null}
        {tab === "Settings" && manager ? (
          <StaffSettings
            workspaceRead={workspace}
            data={data}
            busy={busy}
            op={op}
            reload={reload}
            onDirtyChange={setSettingsDirty}
            onBusyChange={setSettingsBusy}
          />
        ) : null}
        {tab === "Reconciliation"
          ? workspaceStatus(
              "Loading reconciliation…",
              <SkeletonDataTable
                label="Reconciliation"
                columns={["Record", "Status", "Details"].map(
                  (heading) => [heading, "Example"] as const,
                )}
              />,
            )
          : null}
        {tab === "Reconciliation" && currentOrders ? (
          <div>
            <h2>Order exceptions</h2>
            <p>
              Review stock shortages and payments or sales received after expiry
              or cash-session close. Resolution records evidence without
              rewriting the sale.
            </p>
            <Button
              variant="outline"
              className="w-full"
              onClick={() => {
                clearOrderFilters();
                navigateSection("Orders");
                setScopeFilter("exceptions");
              }}
            >
              Review order exceptions ({data.orderQueues?.exceptions ?? 0})
            </Button>
            <h2>Import decisions</h2>
            <p>
              Beta opening balances are provisional. Review stock, missing SKUs,
              locale policy differences, and similar historical orders here.
            </p>
            {workSort.control}
            {workSort.rows.map((w: any) => (
              <details className="staff-card staff-work-item" key={w.id}>
                <summary>
                  <span className="staff-record-identity">
                    <strong>
                      {w.detail.sku || w.detail.temporarySku || w.id}
                    </strong>
                    <small>{recordKindLabel(w.kind)}</small>
                  </span>
                  <ChevronDown size={18} aria-hidden="true" />
                </summary>
                <pre>{JSON.stringify(w.detail, null, 2)}</pre>
                <Form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const f = new FormData(e.currentTarget);
                    void op("worklist", {
                      id: w.id,
                      reason: f.get("reason"),
                    });
                  }}
                >
                  <FormLabel>
                    Decision / evidence
                    <Input name="reason" required />
                  </FormLabel>
                  <Button
                    variant="secondary"
                    className="secondary"
                    disabled={busy}
                  >
                    Record decision
                  </Button>
                </Form>
              </details>
            ))}
            {!data.worklist.some((w: any) => !w.resolved) ? (
              <p className="muted">No import decisions waiting for review.</p>
            ) : null}
            <h2>Bank attempts</h2>
            {!(data.attempts || []).some((t: any) => t.state === "pending") ? (
              <p className="muted">No pending bank attempts to reconcile.</p>
            ) : null}
            {attemptSort.control}
            {attemptSort.rows.map((t: any) => (
              <Form
                className="staff-card"
                key={t.id}
                onSubmit={(e) => {
                  e.preventDefault();
                  const f = new FormData(e.currentTarget);
                  void op("attempt-close", {
                    id: t.id,
                    reference: f.get("reference"),
                  });
                }}
              >
                <div className="staff-record-header">
                  <div>
                    <h3>Pending bank payment</h3>
                    <p className="staff-record-meta">
                      {t.id} · {t.environment}
                    </p>
                  </div>
                  <strong>{formatMoney(t.amount)}</strong>
                </div>
                <p>
                  Check the merchant portal first. Only record closure when this
                  attempt is closed and unpaid. An uncertain payment must remain
                  pending.
                </p>
                <FormLabel>
                  Merchant evidence / reference
                  <Input name="reference" required />
                </FormLabel>
                <Button variant="secondary" className="secondary">
                  Record closed, unpaid attempt
                </Button>
              </Form>
            ))}
            <h2>Pending jobs</h2>
            {jobSort.control}
            {!data.jobs.length ? (
              <p className="muted">No queued jobs.</p>
            ) : null}
            <div className="staff-record-list">
              {jobSort.rows.map((j: any) => (
                <section className="staff-card" key={j.id}>
                  <div className="staff-record-header">
                    <div>
                      <h3>{recordKindLabel(j.kind)}</h3>
                      <small className="staff-record-meta">Job {j.id}</small>
                    </div>
                    <span className="staff-record-state" data-state={j.state}>
                      {j.state === "failed"
                        ? "Failed"
                        : j.state === "pending"
                          ? "Pending"
                          : j.state}
                    </span>
                  </div>
                  <p>{j.error || "Awaiting worker"}</p>
                  {j.state === "failed" ? (
                    <Form
                      className="staff-record-retry"
                      onSubmit={(e) => {
                        e.preventDefault();
                        const f = new FormData(e.currentTarget);
                        void op("job-retry", {
                          id: j.id,
                          reason: f.get("reason"),
                        });
                      }}
                    >
                      <FormLabel>
                        Retry reason
                        <Input name="reason" maxLength={1000} required />
                      </FormLabel>
                      <Button variant="outline" disabled={busy}>
                        Queue failed job again
                      </Button>
                    </Form>
                  ) : null}
                </section>
              ))}
            </div>
            <h2>Devices</h2>
            {deviceSort.control}
            {!data.devices.length ? (
              <p className="muted">
                No tills prepared yet. Sign in on the POS to prepare a device.
              </p>
            ) : null}
            <div className="staff-record-list">
              {deviceSort.rows.map((d: any) => (
                <section className="staff-card" key={d.id}>
                  <div className="staff-record-header">
                    <div>
                      <h3>{d.name}</h3>
                      <p className="staff-record-meta">
                        Authorization expires{" "}
                        {new Date(d.expires_at).toLocaleString()}
                      </p>
                    </div>
                    <div className="staff-record-actions">
                      <span className="staff-record-state">
                        {d.revoked
                          ? "Revoked"
                          : Date.parse(d.expires_at) <= Date.now()
                            ? "Expired"
                            : "Active"}
                      </span>
                      {!d.revoked ? (
                        <Button
                          variant="outline"
                          disabled={busy}
                          onClick={() => op("device-revoke", { id: d.id })}
                        >
                          Revoke
                        </Button>
                      ) : null}
                    </div>
                  </div>
                </section>
              ))}
            </div>
          </div>
        ) : null}
        {tab === "Support reports" && reporting ? (
          <SupportReports manager={manager} actorId={String(data.actor.id)} />
        ) : null}
        {tab === "Reports" ? (
          <section className="staff-sales-report">
            {workspaceStatus(
              "Loading sales for the selected filters…",
              <SalesReportSkeleton taxPolicy={data.tax} />,
            )}
            {currentOrders ? (
              <SalesReport
                metric={salesMetric}
                setMetric={setSalesMetric}
                count={data.orderSummary?.count ?? orders.length}
                net={net}
                tax={tax}
                taxPolicy={data.tax}
                tenders={data.tenderTotals || { USD: 0, KHR: 0 }}
                payments={data.paymentTotals || []}
              />
            ) : null}
            <p>
              Historical candidates remain separate until reconciliation. Beta
              reports are provisional.
            </p>
            <Button
              variant="default"
              className="button"
              disabled={!currentOrders || busy}
              onClick={async () => {
                try {
                  const blob = await requestBlob(
                    `/shop-api/sales-export?${query}`,
                  );
                  const a = document.createElement("a");
                  a.href = URL.createObjectURL(blob);
                  a.download = brandFilename("sales.csv");
                  a.click();
                  URL.revokeObjectURL(a.href);
                } catch (e) {
                  setError((e as Error).message);
                }
              }}
            >
              Export sales CSV
            </Button>
            <h2>Recent refund records</h2>
            <p className="muted">
              The filters above apply to orders and sales totals. This list
              shows the latest 100 recorded refunds.
            </p>
            {!data.refunds.length ? (
              <p className="muted">No refunds recorded.</p>
            ) : null}
            {currentOrders ? refundSort.control : null}
            {currentOrders &&
              refundSort.rows.map((r: any) => (
                <p key={r.id}>
                  {formatMoney(r.amount)} · {r.method} · {r.reason}
                </p>
              ))}
          </section>
        ) : null}
        {tab === "Audit"
          ? workspaceStatus(
              "Loading activity…",
              <SkeletonDataTable
                label="Activity"
                columns={["When", "Actor", "Actions", "Target"].map(
                  (heading) => [heading, "Example"] as const,
                )}
              />,
            )
          : null}
        {tab === "Audit" && currentOrders ? (
          <>
            <p className="muted">
              Latest 100 recorded operations. Open evidence to review the reason
              and original values.
            </p>

            <TableRegion label="Audit" empty={!data.audit.length}>
              <table>
                <thead>
                  <tr>
                    {auditSorting.header("date", "When")}
                    {auditSorting.header("actor", "Actor")}
                    {auditSorting.header("action", "Actions")}
                    {auditSorting.header("target", "Target")}
                  </tr>
                </thead>
                <tbody>
                  {!data.audit.length ? (
                    <tr>
                      <td colSpan={4}>
                        <EmptyState
                          title="No recorded operations yet"
                          description="Recorded staff operations will appear here."
                        />
                      </td>
                    </tr>
                  ) : null}
                  {auditSorting.rows.map((r: any) => (
                    <tr key={r.id}>
                      <td>{new Date(r.created_at).toLocaleString()}</td>
                      <td>{r.actor}</td>
                      <td>{r.action}</td>
                      <td>
                        {r.target}
                        {manager && r.detail ? (
                          <details>
                            <summary>View evidence</summary>
                            <pre>{JSON.stringify(r.detail, null, 2)}</pre>
                          </details>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableRegion>
          </>
        ) : null}
        {order ? (
          <StaffDialog
            title={order.reference}
            busy={busy}
            onClose={() => {
              setOrder(null);
              setOrderCorrectionOpen(false);
            }}
          >
            {tab === "Customers"
              ? null
              : workspaceStatus(
                  "Loading order details…",
                  <OrderQueueSkeleton />,
                )}
            {currentOrders || tab === "Customers" ? (
              <>
                <p className="error" role="alert">
                  {error}
                </p>
                {data.actor.role !== "reader" ? (
                  <a
                    className="button"
                    href={`/staff/receipt/${order.id}`}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    View / print A4 receipt
                  </a>
                ) : null}
                <p>
                  {t(paymentLabel(order.payment))} ·{" "}
                  {t(fulfillmentLabel(order.fulfillment))} ·{" "}
                  {order.quote.method === "delivery" ? "Delivery" : "Pickup"} ·{" "}
                  {receiptPaymentMethod(
                    order.method,
                    order.cash,
                    order.quote.total,
                    "en",
                    order.external_payment?.label,
                  )}
                  {order.state === "cancelled" ? " · Cancelled" : ""}
                </p>
                <OrderCustomerDetails customer={order.customer} empty="Guest" />
                {order.quote.lines.map((l) => (
                  <p key={l.productId}>
                    {l.quantity} × {l.title} ·{" "}
                    {formatMoney(l.gross - l.discount)}
                  </p>
                ))}
                <strong>Total {formatMoney(order.quote.total)}</strong>
                {order.exception ? (
                  <div>
                    <p className="error">{order.exception}</p>
                    {manager ? (
                      <Form
                        onSubmit={(e) => {
                          e.preventDefault();
                          const f = new FormData(e.currentTarget);
                          void op("exception-resolve", {
                            orderId: order.id,
                            expectedException: order.exception,
                            reason: f.get("reason"),
                            resumeFulfillment:
                              f.get("resumeFulfillment") === "on",
                          });
                        }}
                      >
                        <FormLabel>
                          Resolution / reconciliation evidence
                          <Input name="reason" required maxLength={2000} />
                        </FormLabel>
                        <p>
                          Correct stock using Update stock in Catalog first.
                          Record how any payment or late cash was reconciled.
                        </p>
                        {order.state === "cancelled" &&
                        order.payment === "confirmed" ? (
                          <FormLabel className="check">
                            <Input type="checkbox" name="resumeFulfillment" />
                            Reopen this paid order for fulfillment after
                            reviewing stock
                          </FormLabel>
                        ) : null}
                        <Button variant="outline" disabled={busy}>
                          Resolve exception
                        </Button>
                      </Form>
                    ) : null}
                  </div>
                ) : null}
                {order.sponsorship &&
                order.sponsorship.status !== "accepted" ? (
                  <div className="review-notice">
                    <div>
                      <strong>Sponsorship: {order.sponsorship.status}</strong>
                      <p>
                        {canRefundCancelledSponsorship
                          ? "This sponsorship was confirmed before cancellation. Recorded payments can be refunded. Fulfillment and returns stay locked."
                          : "Payment and fulfillment stay locked until the reviewed price is confirmed by the customer."}
                      </p>
                      {manager ? (
                        <Button
                          variant="secondary"
                          type="button"
                          className="secondary"
                          onClick={() => {
                            navigateSection("Sponsorship");
                          }}
                        >
                          Open sponsorship reviews
                        </Button>
                      ) : null}
                    </div>
                  </div>
                ) : null}
                {manager &&
                order.state === "cancelled" &&
                ["unpaid", "pending"].includes(order.payment) &&
                !order.sponsorship &&
                !order.legacy &&
                !order.historical &&
                order.channel === "web" ? (
                  <Button
                    variant="outline"
                    disabled={busy}
                    onClick={() => {
                      setReopenAction({
                        orderId: order.id,
                        reference: order.reference,
                      });
                      setReopenDialog(true);
                    }}
                  >
                    Reopen unpaid order
                  </Button>
                ) : null}
                {order.fulfillmentUndo ? (
                  <Button
                    variant="outline"
                    disabled={busy}
                    onClick={() => {
                      setUndoAction(order.fulfillmentUndo!);
                      setUndoDialog(true);
                    }}
                  >
                    <Undo2 size={16} />
                    Undo last status change
                  </Button>
                ) : null}
                <OrderCancellation
                  order={order}
                  manager={manager}
                  busy={busy}
                  error={error}
                  onCancel={() => op("cancel", { orderId: order.id })}
                  onRefund={() => setOrderCorrectionOpen(true)}
                />
                <OrderWorkflow
                  key={order.id}
                  order={order}
                  manager={manager}
                  canFulfill={canFulfill}
                  busy={busy}
                  sessions={data.sessions || []}
                  tillManagementEnabled={
                    data.policy?.tillManagementEnabled === true
                  }
                  rate={data.policy?.rate ?? brand.operations.defaultCashRate}
                  defaultChangeCurrency={data.policy?.changeCurrency ?? "USD"}
                  onOperation={op}
                  paymentOptions={data.paymentOptions}
                  onCheckPayment={checkOfficePayment}
                  onPreparePayway={prepareOfficePayway}
                />
                {manager ? (
                  <details
                    ref={correctionsRef}
                    className="order-corrections"
                    open={orderCorrectionOpen}
                    onToggle={(e) =>
                      setOrderCorrectionOpen(e.currentTarget.open)
                    }
                  >
                    <summary>Refunds, returns & cancellation</summary>
                    <p>
                      Refunded: {formatMoney(order.refunded)} · Remaining
                      refundable:{" "}
                      {formatMoney(
                        isPaid(order) ? order.quote.total - order.refunded : 0,
                      )}
                    </p>
                    <fieldset
                      className="order-controls"
                      disabled={
                        busy ||
                        !canFulfill ||
                        (sponsorshipLocked && !canRefundCancelledSponsorship)
                      }
                    >
                      {manager ? (
                        <>
                          <Form
                            onSubmit={(e) => {
                              e.preventDefault();
                              const f = new FormData(e.currentTarget);
                              try {
                                void op("refund", {
                                  orderId: order.id,
                                  key: crypto.randomUUID(),
                                  amount: parseMoney(String(f.get("amount"))),
                                  reason: f.get("reason"),
                                  externalReference: f.get("externalReference"),
                                  ...(f.get("sessionId")
                                    ? { sessionId: f.get("sessionId") }
                                    : {}),
                                  cashCurrency: f.get("cashCurrency") || "USD",
                                });
                              } catch (e) {
                                setError((e as Error).message);
                              }
                            }}
                          >
                            <h3>Refund payment</h3>
                            <p>
                              Remaining refundable{" "}
                              {formatMoney(
                                isPaid(order)
                                  ? order.quote.total - order.refunded
                                  : 0,
                              )}
                              .{" "}
                              {order.method === "external"
                                ? "Arrange the refund with the external payment provider first and record its reference. No shop cash is paid out."
                                : "Bank refunds must be performed in the merchant portal first."}
                            </p>
                            <FormLabel>
                              USD amount
                              <Input
                                name="amount"
                                inputMode="decimal"
                                required
                              />
                            </FormLabel>
                            <FormLabel>
                              Reason
                              <Input name="reason" required />
                            </FormLabel>
                            <FormLabel>
                              External refund reference
                              <Input
                                name="externalReference"
                                required={["payway", "stripe", "paypal", "external"].includes(
                                  order.method,
                                )}
                                maxLength={200}
                              />
                            </FormLabel>
                            {!["payway", "stripe", "paypal"].includes(order.method) &&
                            order.method !== "external" ? (
                              <FormLabel>
                                Cash refund currency
                                <SelectField
                                  aria-label="Cash refund currency"
                                  name="cashCurrency"
                                  defaultValue="USD"
                                >
                                  <option value="USD">USD</option>
                                  <option value="KHR">
                                    KHR at current cash rate
                                  </option>
                                </SelectField>
                              </FormLabel>
                            ) : null}
                            {data.policy?.tillManagementEnabled &&
                            !["payway", "stripe", "paypal"].includes(order.method) &&
                            order.method !== "external" ? (
                              <FormLabel>
                                Cash session
                                <SelectField
                                  aria-label="Cash session"
                                  name="sessionId"
                                >
                                  <option value="">Select session</option>
                                  {data.sessions
                                    .filter((s: any) => !s.closed_at)
                                    .map((s: any) => (
                                      <option key={s.id} value={s.id}>
                                        {s.id.slice(0, 8)}
                                      </option>
                                    ))}
                                </SelectField>
                              </FormLabel>
                            ) : null}
                            <Button
                              variant="secondary"
                              className="secondary"
                              disabled={
                                busy ||
                                !isPaid(order) ||
                                order.refunded >= order.quote.total
                              }
                            >
                              Record refund
                            </Button>
                          </Form>
                          <fieldset
                            className="m-0 min-w-0"
                            disabled={sponsorshipLocked}
                          >
                            <Form
                              onSubmit={(e) => {
                                e.preventDefault();
                                const f = new FormData(e.currentTarget);
                                void op("return", {
                                  orderId: order.id,
                                  key: crypto.randomUUID(),
                                  productId: f.get("productId"),
                                  quantity: Number(f.get("quantity")),
                                  restock: f.get("restock") === "on",
                                  reason: f.get("reason"),
                                });
                              }}
                            >
                              <h3>Return books</h3>
                              <FormLabel>
                                Book
                                <SelectField aria-label="Book" name="productId">
                                  {order.quote.lines.map((l) => (
                                    <option
                                      key={l.productId}
                                      value={l.productId}
                                    >
                                      {l.title} (returned{" "}
                                      {order.returned[l.productId] || 0}/
                                      {l.quantity})
                                    </option>
                                  ))}
                                </SelectField>
                              </FormLabel>
                              <FormLabel>
                                Quantity
                                <Input
                                  type="number"
                                  name="quantity"
                                  min="1"
                                  defaultValue="1"
                                  required
                                />
                              </FormLabel>
                              <FormLabel className="check">
                                <Input name="restock" type="checkbox" />
                                Restock returned books
                              </FormLabel>
                              <FormLabel>
                                Reason
                                <Input name="reason" required />
                              </FormLabel>
                              <Button
                                variant="secondary"
                                className="secondary"
                                disabled={
                                  busy ||
                                  !isPaid(order) ||
                                  order.quote.lines.every(
                                    (l) =>
                                      (order.returned[l.productId] || 0) >=
                                      l.quantity,
                                  )
                                }
                              >
                                Record goods return
                              </Button>
                            </Form>
                          </fieldset>
                        </>
                      ) : null}
                    </fieldset>
                    {manager &&
                    order.sponsorship &&
                    order.sponsorship.status !== "accepted" &&
                    order.state !== "cancelled" ? (
                      <Button
                        variant="secondary"
                        className="secondary"
                        disabled={busy}
                        onClick={() => op("cancel", { orderId: order.id })}
                      >
                        Cancel sponsorship request
                      </Button>
                    ) : null}
                  </details>
                ) : null}
              </>
            ) : null}
          </StaffDialog>
        ) : null}
        {stockProduct && tab === "Catalog" ? (
          <StaffDialog
            className="staff-stock-dialog"
            title={
              canUpdateStock(stockProduct) ? "Update stock" : "Stock history"
            }
            busy={busy}
            onClose={() => setStockProduct(null)}
          >
            <p className="error" role="alert">
              {error}
            </p>
            <StockPanel
              key={stockProduct.id}
              product={stockProduct}
              stock={data.stock.find(
                (s: any) => s.product_id === stockProduct.id,
              )}
              editable={manager}
              busy={busy}
              onSave={async (command) => {
                const saved = await op("stock", command);
                if (saved) {
                  setStockProduct(null);
                  setCatalogStatus("Stock updated.");
                }
                return saved;
              }}
            />
          </StaffDialog>
        ) : null}
      </main>
    </StaffDialogScope>
  );
  return (
    <StaffManualRefresh.Provider value={manualRefresh}>
      {content}
    </StaffManualRefresh.Provider>
  );
}
