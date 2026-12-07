"use client";

import brand from "@/domain/brand.json";
import { SkeletonText } from "./ui/loading";
import { StaffReadStatus } from "./staff-read";
import {
  emailDeliveryDescription,
  sponsorshipEmailDescription,
  sponsorshipEmailRules,
  ghostNewslettersDescription,
  marketingDescription,
  financeDescription,
  EmailDeliverySkeleton,
  FinanceSettingsSkeleton,
  GhostSettingsSkeleton,
  MarketingSettingsSkeleton,
  SponsorshipEmailSkeleton,
} from "./settings-loading";
import { ResellerSettingsSkeleton } from "./resellers-settings-loading";
import { StatusMessage } from "./ui/status-message";
import { Form } from "@/components/ui/form";
import { FormLabel } from "@/components/ui/form-label";
import { useEffect, useMemo, useState } from "react";
import { useStaffLanguage } from "@/staff-languages/provider";
import { lazyStaffSection } from "./lazy-staff-section";
import { Input } from "./ui/input";
import { Button } from "./ui/button";
import { defaultStorefrontSettings } from "@/domain/storefront";
import { TaxSettings } from "./tax-settings";
import { ReceiptSettings } from "./receipt-settings";
import {
  SettingsWorkspace,
  SettingsSummary,
  type SettingsState,
} from "./settings-workspace";
import "./settings-workspace.css";
import { PaymentOptionsSettings } from "./payment-options-settings";
const ResellersSettings = lazyStaffSection(
  "Resellers",
  () => import("./resellers-settings"),
  <>
    <h2>
      <SkeletonText>Resellers</SkeletonText>
    </h2>
    <ResellerSettingsSkeleton />
  </>,
);
const SupportFinanceSettings = lazyStaffSection(
  "Finance reports",
  () => import("./support-finance-settings"),
  <>
    <h2>
      <SkeletonText>Finance reports</SkeletonText>
    </h2>
    <p>
      <SkeletonText>{financeDescription}</SkeletonText>
    </p>
    <FinanceSettingsSkeleton />
  </>,
);
const SponsorshipEmailSettings = lazyStaffSection(
  "Sponsorship emails",
  () => import("./sponsorship-email-settings"),
  <section className="sponsorship-email-settings">
    <h2>
      <SkeletonText>Sponsorship emails</SkeletonText>
    </h2>
    <p>
      <SkeletonText>{sponsorshipEmailDescription}</SkeletonText>
    </p>
    <p>
      <SkeletonText>{sponsorshipEmailRules}</SkeletonText>
    </p>
    <SponsorshipEmailSkeleton />
  </section>,
);
const EmailDeliverySettings = lazyStaffSection(
  "Email delivery",
  () => import("./email-delivery-settings"),
  <section className="email-settings">
    <div className="email-heading">
      <div>
        <h2>
          <SkeletonText>Shop email</SkeletonText>
        </h2>
        <p>
          <SkeletonText>{emailDeliveryDescription}</SkeletonText>
        </p>
      </div>
      <Button>
        <SkeletonText>Reload saved settings</SkeletonText>
      </Button>
    </div>
    <EmailDeliverySkeleton />
  </section>,
);
const GhostSettings = lazyStaffSection(
  "Ghost newsletters & contests",
  () => import("./ghost-settings"),
  <section className="ghost-settings">
    <h2>
      <SkeletonText>Ghost newsletters</SkeletonText>
    </h2>
    <p>
      <SkeletonText>{ghostNewslettersDescription}</SkeletonText>
    </p>
    <Button variant="outline">
      <SkeletonText>Refresh Ghost status</SkeletonText>
    </Button>
    <GhostSettingsSkeleton />
  </section>,
);
const DatabaseBackupSettings = lazyStaffSection(
  "Database backups",
  () => import("./database-backup-settings"),
  <>
    <h2>
      <SkeletonText>Database backups</SkeletonText>
    </h2>
    <p>
      <SkeletonText>
        Copy the shop database to a private bucket on a schedule. Restore is a
        manual procedure.
      </SkeletonText>
    </p>
  </>,
);
const MarketingSettings = lazyStaffSection(
  "Mautic (legacy)",
  () => import("./marketing-settings"),
  <section className="marketing-settings">
    <div className="marketing-heading">
      <div>
        <h2>
          <SkeletonText>Mautic &amp; book news</SkeletonText>
        </h2>
        <p>
          <SkeletonText>{marketingDescription}</SkeletonText>
        </p>
      </div>
      <Button variant="outline">
        <SkeletonText>Refresh marketing</SkeletonText>
      </Button>
    </div>
    <MarketingSettingsSkeleton />
  </section>,
);
export function StaffSettings({
  data,
  workspaceRead,
  busy,
  op,
  reload,
  onDirtyChange,
  onBusyChange,
}: {
  workspaceRead: Pick<
    React.ComponentProps<typeof StaffReadStatus>,
    "loading" | "error" | "reload"
  > & { data: unknown };
  data: any;
  busy: boolean;
  op: (operation: string, body: unknown) => Promise<boolean>;
  reload: () => Promise<void>;
  onDirtyChange: (dirty: boolean) => void;
  onBusyChange: (busy: boolean) => void;
}) {
  const { t } = useStaffLanguage();
  const [settingsStatus, setSettingsStatus] = useState("");
  const [posSettingsStatus, setPosSettingsStatus] = useState("");
  const [storeDirty, setStoreDirty] = useState(false);
  const [posDirty, setPosDirty] = useState(false);
  const [taxDirty, setTaxDirty] = useState(false);
  const [receiptDirty, setReceiptDirty] = useState(false);
  const [receiptBusy, setReceiptBusy] = useState(false);
  const [states, setStates] = useState<Record<string, SettingsState>>({});
  const reports = useMemo(
    () =>
      Object.fromEntries(
        [
          "email",
          "sponsorship-emails",
          "newsletters",
          "contests",
          "advanced",
          "payments",
          "finance",
          "resellers",
          "database-backups",
        ].map((id) => [
          id,
          (next: SettingsState) =>
            setStates((old) =>
              old[id]?.dirty === next.dirty && old[id]?.busy === next.busy
                ? old
                : { ...old, [id]: next },
            ),
        ]),
      ),
    [],
  );
  const allStates = {
    ...states,
    storefront: { dirty: storeDirty, busy },
    pos: { dirty: posDirty, busy },
    tax: { dirty: taxDirty, busy },
    receipts: { dirty: receiptDirty, busy: receiptBusy },
  };
  const dirty = Object.values(allStates).some((s) => s.dirty);
  const working = Object.values(allStates).some((s) => s.busy);
  const lowStockThreshold =
    data.storefront?.lowStockThreshold ??
    defaultStorefrontSettings.lowStockThreshold;
  useEffect(() => {
    onDirtyChange(dirty);
  }, [dirty, onDirtyChange]);
  useEffect(() => {
    onBusyChange(working);
    return () => onBusyChange(false);
  }, [working, onBusyChange]);
  useEffect(() => {
    const guard = (e: BeforeUnloadEvent) => {
      if (dirty || working) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", guard);
    return () => window.removeEventListener("beforeunload", guard);
  }, [dirty, working]);
  return (
    <SettingsWorkspace
      states={allStates}
      busy={working}
      sections={[
        {
          id: "storefront",
          label: "Storefront",
          group: "Shop",
          content: (
            <>
              <h2>Storefront</h2>
              <p className="settings-note">
                How readers browse and order books, including wording shared with the POS.
              </p>
              <Form
                key={JSON.stringify(data.storefront)}
                className="staff-card"
                onReset={() => {
                  setStoreDirty(false);
                  setSettingsStatus("");
                }}
                onChange={() => {
                  setSettingsStatus("");
                  setStoreDirty(true);
                }}
                onSubmit={async (e) => {
                  e.preventDefault();
                  const form = new FormData(e.currentTarget);
                  const donationMode = form.has("donationMode");
                  const saved = await op("storefront-settings", {
                    selectionMode: form.get("selectionMode"),
                    ...(donationMode !== (data.storefront?.donationMode === true)
                      ? { donationMode }
                      : {}),
                    hideOutOfStock: form.has("hideOutOfStock"),
                    lowStockThreshold: Number(form.get("lowStockThreshold")),
                    downloadSignup: form.has("downloadSignup"),
                    khmerSearchEnabled: form.has("khmerSearchEnabled"),
                  });
                  if (saved) {
                    setSettingsStatus("Storefront settings saved.");
                    setStoreDirty(false);
                  }
                }}
              >
                <fieldset disabled={busy}>
                  <legend>{t("Ordering")}</legend>
                  <FormLabel className="radio">
                    <Input
                      type="checkbox"
                      role="switch"
                      name="donationMode"
                      defaultChecked={data.storefront?.donationMode === true}
                      aria-describedby="donation-mode-help"
                    />
                    {t("Donation mode")}
                  </FormLabel>
                  <p id="donation-mode-help" className="muted">
                    {t("Use donation wording for new orders, including checkout, the POS, and receipts. Prices and tax follow their own settings. Refresh the POS catalog to apply this change on a prepared till.")}
                  </p>
                </fieldset>
                <fieldset disabled={busy}>
                  <legend>Book selection style</legend>
                  <p>
                    Favorites makes choosing books familiar. Both styles keep
                    the same saved books, quantities and checkout.
                  </p>
                  <FormLabel className="radio">
                    <Input
                      type="radio"
                      name="selectionMode"
                      value="favorites"
                      defaultChecked={data.storefront?.selectionMode !== "cart"}
                    />
                    Favorites · heart icon (default)
                  </FormLabel>
                  <FormLabel className="radio">
                    <Input
                      type="radio"
                      name="selectionMode"
                      value="cart"
                      defaultChecked={data.storefront?.selectionMode === "cart"}
                    />
                    Shopping cart · bag icon
                  </FormLabel>
                </fieldset>
                <fieldset disabled={busy}>
                  <legend>Stock visibility & alerts</legend>
                  <FormLabel className="radio">
                    <Input
                      type="checkbox"
                      role="switch"
                      name="hideOutOfStock"
                      defaultChecked={
                        data.storefront?.hideOutOfStock ??
                        defaultStorefrontSettings.hideOutOfStock
                      }
                      aria-describedby="stock-visibility-help"
                    />
                    Hide out-of-stock books
                  </FormLabel>
                  <p id="stock-visibility-help" className="muted">
                    Hide from browsing, search and featured books in both shops.
                    Staff and existing book links stay available. Free eBooks
                    remain visible.
                  </p>
                  <FormLabel htmlFor="low-stock-threshold">
                    Low-stock threshold (available copies)
                  </FormLabel>
                  <Input
                    id="low-stock-threshold"
                    type="number"
                    name="lowStockThreshold"
                    min={0}
                    max={1_000_000}
                    step={1}
                    required
                    inputMode="numeric"
                    defaultValue={lowStockThreshold}
                    aria-describedby="low-stock-help"
                  />
                  <p id="low-stock-help" className="muted">
                    Flag published physical books with this many available
                    copies or fewer in Catalog and Stock. Default: 100. Reserved
                    copies are excluded; bundles use component availability.
                  </p>
                </fieldset>
                <fieldset disabled={busy}>
                  <legend>Search</legend>
                  <FormLabel className="radio">
                    <Input
                      type="checkbox"
                      role="switch"
                      name="khmerSearchEnabled"
                      defaultChecked={
                        data.storefront?.khmerSearchEnabled ??
                        defaultStorefrontSettings.khmerSearchEnabled
                      }
                      aria-describedby="khmer-search-help"
                    />
                    Enable Khmer search
                  </FormLabel>
                  <p id="khmer-search-help" className="muted">
                    Ignore invisible Khmer word separators and find words typed
                    together or separately. Applies to both shops, Staff
                    Catalog, Book Share and POS. Shops without Khmer can turn
                    this off. Refresh each prepared POS online to adopt a
                    change.
                  </p>
                </fieldset>
                <fieldset disabled={busy}>
                  <legend>Free downloads</legend>
                  <FormLabel className="radio">
                    <Input
                      type="checkbox"
                      role="switch"
                      name="downloadSignup"
                      defaultChecked={
                        data.storefront?.downloadSignup ??
                        defaultStorefrontSettings.downloadSignup
                      }
                      aria-describedby="download-signup-help"
                    />
                    Ask for a signup before eBook and audio downloads
                  </FormLabel>
                  <p id="download-signup-help" className="muted">
                    Readers give a name and a phone number, an email or both,
                    once per device. Emails get a confirmation link before
                    joining the Ghost newsletter; phone numbers are saved as
                    unverified customer contacts. Samples stay open. The files
                    themselves stay public on their current hosts.
                  </p>
                </fieldset>
                <Button
                  variant="default"
                  className="button"
                  disabled={busy || !storeDirty}
                >
                  Save storefront settings
                </Button>
                <Button type="reset" disabled={busy || !storeDirty}>
                  Discard changes
                </Button>
                <StatusMessage>{settingsStatus}</StatusMessage>
                <p className="muted">
                  The label, icon, buttons and empty state change together in
                  both languages. Saved selections are retained.
                </p>
              </Form>
            </>
          ),
        },
        {
          id: "receipts",
          label: "Store & receipts",
          group: "Shop",
          content: (
            <ReceiptSettings
              initial={data.receipts}
              onDirtyChange={setReceiptDirty}
              onBusyChange={setReceiptBusy}
              onSaved={reload}
            />
          ),
        },
        {
          id: "tax",
          label: "Tax",
          group: "Shop",
          content: (
            <>
              <h2>Tax</h2>
              <p className="settings-note">
                One tax setting for every book, in both shops and at the POS.
              </p>
              <TaxSettings
                policy={data.tax}
                busy={busy}
                save={(next) => op("tax-policy", next)}
                onDirtyChange={setTaxDirty}
              />
            </>
          ),
        },
        {
          id: "pos",
          label: "POS & cash",
          group: "Shop",
          content: (
            <>
              <h2>POS &amp; cash</h2>
              <p className="settings-note">
                Till management, discounts, exchange rates and offline access.
              </p>
              <Form
                key={JSON.stringify(data.policy)}
                className="staff-card"
                onReset={() => {
                  setPosDirty(false);
                  setPosSettingsStatus("");
                }}
                onChange={() => {
                  setPosSettingsStatus("");
                  setPosDirty(true);
                }}
                onSubmit={async (e) => {
                  e.preventDefault();
                  const f = new FormData(e.currentTarget);
                  const saved = await op("cash-policy", {
                    tillManagementEnabled:
                      f.get("tillManagementEnabled") === "on",
                    cashierDiscountsEnabled:
                      f.get("cashierDiscountsEnabled") === "on",
                    rate: Number(f.get("rate")),
                    offlineHours: Number(f.get("hours")),
                    reason: f.get("reason"),
                  });
                  if (saved) {
                    setPosSettingsStatus("POS & cash settings saved.");
                    setPosDirty(false);
                  }
                }}
              >
                <FormLabel className="check">
                  <Input
                    disabled={busy}
                    type="checkbox"
                    name="tillManagementEnabled"
                    defaultChecked={data.policy?.tillManagementEnabled === true}
                  />
                  Enable till management
                </FormLabel>
                <p>
                  Off by default: sell without opening a cash session and use
                  multiple POS tabs or devices. Turn on to count opening and
                  closing cash and limit this browser to one selling tab.
                </p>
                <FormLabel className="check">
                  <Input
                    disabled={busy}
                    type="checkbox"
                    name="cashierDiscountsEnabled"
                    defaultChecked={
                      data.policy?.cashierDiscountsEnabled !== false
                    }
                    aria-describedby="cashier-discounts-help"
                  />
                  Allow cashiers to apply discounts
                </FormLabel>
                <p id="cashier-discounts-help">
                  On by default for new POS sales. Turn off to require a manager
                  or admin to sign in and complete discounted sales. Refresh
                  each POS after changing this; prepared offline permissions
                  last until their current expiry. Existing orders are
                  unaffected.
                </p>
                <FormLabel>
                  KHR per USD
                  <Input
                    disabled={busy}
                    name="rate"
                    type="number"
                    min="1000"
                    max="10000"
                    defaultValue={data.policy?.rate ?? brand.operations.defaultCashRate}
                    required
                  />
                </FormLabel>
                <FormLabel>
                  Offline authorization hours
                  <Input
                    disabled={busy}
                    name="hours"
                    type="number"
                    min="1"
                    max="168"
                    defaultValue={data.policy?.offlineHours || 48}
                    required
                  />
                </FormLabel>
                <FormLabel>
                  Reason
                  <Input name="reason" required disabled={busy} />
                </FormLabel>
                <Button
                  pending={busy}
                  pendingLabel="Saving…"
                  variant="default"
                  disabled={busy || !posDirty}
                >
                  Save POS & cash settings
                </Button>
                <Button type="reset" disabled={busy || !posDirty}>
                  Discard changes
                </Button>
                <StatusMessage>{posSettingsStatus}</StatusMessage>
                <p>
                  Use Setup → Refresh this POS on prepared devices to apply
                  changes. They keep their saved policy while offline; completed
                  sales are never repriced.
                </p>
              </Form>
            </>
          ),
        },
        {
          id: "payments",
          label: "Payment options",
          group: "Shop",
          content: (
            <PaymentOptionsSettings
              key={data.paymentOptions?.version ?? 0}
              saved={data.paymentOptions ?? { version: 0, methods: [] }}
              initialMethodLabel={data.initialExternalPaymentLabel ?? ""}
              busy={busy}
              op={op}
              onStateChange={reports.payments}
            />
          ),
        },
        ...(data.actor.role === "admin"
          ? [
              {
                id: "resellers",
                label: "Resellers",
                group: "Shop",
                content: (
                  <ResellersSettings
                    actorId={String(data.actor.id)}
                    onStateChange={reports.resellers}
                  />
                ),
              },
            ]
          : []),
        {
          id: "finance",
          label: "Finance reports",
          group: "Communication",
          content: <SupportFinanceSettings onStateChange={reports.finance} />,
        },
        {
          id: "sponsorship-emails",
          label: "Sponsorship emails",
          group: "Communication",
          content: (
            <SponsorshipEmailSettings
              onStateChange={reports["sponsorship-emails"]}
            />
          ),
        },
        {
          id: "email",
          label: "Email delivery",
          group: "Communication",
          content: <EmailDeliverySettings onStateChange={reports.email} />,
        },
        {
          id: "newsletters",
          label: "Ghost newsletters",
          group: "Communication",
          content: (
            <GhostSettings
              view="newsletters"
              onStateChange={reports.newsletters}
            />
          ),
        },
        {
          id: "contests",
          label: "Landing pages & contests",
          group: "Communication",
          content: (
            <GhostSettings view="contests" onStateChange={reports.contests} />
          ),
        },
        ...(data.actor.role === "admin"
          ? [
              {
                id: "database-backups",
                label: t("Database backups"),
                group: "Administration",
                content: (
                  <DatabaseBackupSettings
                    onStateChange={reports["database-backups"]}
                  />
                ),
              },
            ]
          : []),
        {
          id: "advanced",
          label: "Advanced",
          group: "Administration",
          content: (
            <>
              <h2>Advanced integrations</h2>
              <p className="muted">
                Legacy connections and administrative tools.
              </p>
              <details className="settings-details">
                <SettingsSummary>Mautic (legacy)</SettingsSummary>
                <p>
                  Ghost is the current newsletter integration. Keep Mautic off
                  unless you deliberately need the legacy connection.
                </p>
                <MarketingSettings onStateChange={reports.advanced} />
              </details>
            </>
          ),
        },
      ].map((section) =>
        ["storefront", "receipts", "tax", "pos", "payments"].includes(
          section.id,
        )
          ? {
              ...section,
              ready: Boolean(workspaceRead.data),
              status: (
                <StaffReadStatus
                  {...workspaceRead}
                  label={`Loading ${section.label.toLowerCase()} settings…`}
                  indicator={
                    <>
                      <h2>
                        <SkeletonText>{section.label}</SkeletonText>
                      </h2>
                      <div className="staff-card">
                        {[
                          "Saved settings",
                          "Setting details",
                          "Save changes",
                        ].map((label) => (
                          <p key={label}>
                            <SkeletonText>{label}</SkeletonText>
                          </p>
                        ))}
                      </div>
                    </>
                  }
                />
              ),
            }
          : section,
      )}
    />
  );
}
