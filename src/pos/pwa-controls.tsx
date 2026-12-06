import { usePosCopy } from "./language";
import brand from "@/domain/brand.json";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal, flushSync } from "react-dom";
import { Button } from "@/components/ui/button";
import { Download, RefreshCw } from "lucide-react";
import { registerPosWorker, workerShell, activatePosUpdate } from "./pwa";
import { POS_BUILD_ID } from "./version";
import type { UpdateGate } from "./update-gate";

type InstallPrompt = Event & {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};
export function usePosPwa() {
  const [prompt, setPrompt] = useState<InstallPrompt | null>(null);
  const [installed, setInstalled] = useState(false);
  const [updateReady, setUpdateReady] = useState(false);
  const [checking, setChecking] = useState(false);
  const [restarting, setRestarting] = useState(false);
  const [updateNotice, setUpdateNotice] = useState<{
    text: string;
    tone: StatusTone;
  } | null>(null);
  const [reloadOnly, setReloadOnly] = useState(false);
  const registration = useRef<ServiceWorkerRegistration | null>(null);
  const inFlight = useRef(false),
    lastCheck = useRef(0),
    live = useRef(false),
    inspection = useRef(0),
    downloadFailed = useRef(false);
  const inspect = useCallback(async () => {
    const sequence = ++inspection.current;
    const reg = registration.current;
    if (!reg) return;
    let ready = !!reg.waiting;
    let unreadable = false;
    if (!ready && reg.active) {
      try {
        const info = await workerShell(reg.active);
        ready = !!info.buildId && info.buildId !== POS_BUILD_ID;
        unreadable = !info.buildId;
      } catch {
        unreadable = true;
      }
    }
    if (live.current && sequence === inspection.current) {
      setUpdateReady(ready);
      setUpdateNotice(
        ready
          ? { text: "A POS update is ready.", tone: "info" }
          : unreadable
            ? {
                text: "The running POS version could not be verified. Keep this window open and try checking again.",
                tone: "warning",
              }
            : downloadFailed.current
              ? {
                  text: "The update could not finish downloading. Keep using this POS and check for updates again when the connection is available.",
                  tone: "warning",
                }
              : reg.installing
                ? {
                    text: "Downloading the POS update. You can keep working.",
                    tone: "progress",
                  }
                : {
                    text: "This POS is using the latest checked version.",
                    tone: "success",
                  },
      );
    }
  }, []);
  const checkForUpdates = useCallback(
    async (manual = true) => {
      if (inFlight.current) return;
      if (!navigator.onLine) {
        if (manual)
          setUpdateNotice({
            text: "Connect to the internet to check for new updates.",
            tone: "warning",
          });
        return;
      }
      if (
        !manual &&
        (document.hidden || Date.now() - lastCheck.current < 60000)
      )
        return;
      downloadFailed.current = false;
      lastCheck.current = Date.now();
      inFlight.current = true;
      setChecking(true);
      try {
        const reg = registration.current || (await registerPosWorker());
        registration.current = reg;
        await reg.update();
        await inspect();
      } catch {
        if (live.current && manual)
          setUpdateNotice({
            text: "The update check could not finish. Keep using this POS and try again when the connection is available.",
            tone: "warning",
          });
      } finally {
        inFlight.current = false;
        if (live.current) setChecking(false);
      }
    },
    [inspect],
  );
  useEffect(() => {
    live.current = true;
    const display = matchMedia("(display-mode: standalone)");
    const refreshDisplay = () =>
      setInstalled(
        display.matches ||
          (navigator as Navigator & { standalone?: boolean }).standalone ===
            true,
      );
    const offer = (event: Event) => {
      event.preventDefault();
      setPrompt(event as InstallPrompt);
    };
    const installedEvent = () => {
      setInstalled(true);
      setPrompt(null);
    };
    let installing: ServiceWorker | null = null;
    const changed = () => {
      if (installing?.state === "redundant") {
        downloadFailed.current = true;
        inspection.current++;
        if (live.current)
          setUpdateNotice({
            text: "The update could not finish downloading. Keep using this POS and check for updates again when the connection is available.",
            tone: "warning",
          });
        return;
      }
      void inspect();
    };
    const found = () => {
      installing?.removeEventListener("statechange", changed);
      installing = registration.current?.installing || null;
      if (installing && installing.state !== "redundant")
        downloadFailed.current = false;
      installing?.addEventListener("statechange", changed);
      changed();
    };
    const checkOnReturn = () => {
      void checkForUpdates(false);
    };
    refreshDisplay();
    display.addEventListener("change", refreshDisplay);
    window.addEventListener("beforeinstallprompt", offer);
    window.addEventListener("appinstalled", installedEvent);
    void registerPosWorker()
      .then((reg) => {
        if (!live.current) return;
        registration.current = reg;
        reg.addEventListener("updatefound", found);
        found();
        void checkForUpdates(false);
      })
      .catch(() => {});
    window.addEventListener("focus", checkOnReturn);
    window.addEventListener("online", checkOnReturn);
    document.addEventListener("visibilitychange", checkOnReturn);
    window.addEventListener("pageshow", checkOnReturn);
    navigator.serviceWorker?.addEventListener("controllerchange", changed);
    const timer = setInterval(checkOnReturn, 5 * 60000);
    return () => {
      live.current = false;
      inspection.current++;
      clearInterval(timer);
      display.removeEventListener("change", refreshDisplay);
      window.removeEventListener("beforeinstallprompt", offer);
      window.removeEventListener("appinstalled", installedEvent);
      window.removeEventListener("focus", checkOnReturn);
      window.removeEventListener("online", checkOnReturn);
      window.removeEventListener("pageshow", checkOnReturn);
      document.removeEventListener("visibilitychange", checkOnReturn);
      navigator.serviceWorker?.removeEventListener("controllerchange", changed);
      registration.current?.removeEventListener("updatefound", found);
      installing?.removeEventListener("statechange", changed);
    };
  }, [checkForUpdates, inspect]);
  async function install() {
    if (!prompt) return;
    setPrompt(null);
    await prompt.prompt();
    await prompt.userChoice;
  }
  async function restart(
    gate: UpdateGate | null,
    before: () => Promise<void>,
    currentOnly = false,
  ) {
    if (restarting) return;
    flushSync(() => setRestarting(true));
    try {
      setReloadOnly(false);
      if (currentOnly) {
        await before();
        location.reload();
        await new Promise<never>(() => {});
      }
      const reg =
        registration.current ||
        (await navigator.serviceWorker?.getRegistration("/pos/"));
      if (!reg?.waiting) {
        await before();
        location.reload();
        await new Promise<never>(() => {});
        return;
      }
      if (!gate)
        throw Error("Wait for this POS to finish opening, then try again.");
      await gate.exclusive(async () => {
        await before();
        if (!reg.waiting) {
          location.reload();
          await new Promise<never>(() => {});
          return;
        }
        const worker = reg.waiting;
        const info = await workerShell(worker);
        if (!info.ready || !info.buildId)
          throw Error(
            "The downloaded update is incomplete. Reconnect and check for updates again.",
          );
        await activatePosUpdate(worker, info.buildId);
      });
    } catch (error) {
      setUpdateNotice({ text: (error as Error).message, tone: "warning" });
      setReloadOnly(
        (error as Error & { code?: string }).code === "other-pos-window",
      );
    } finally {
      setRestarting(false);
    }
  }
  return {
    canInstall: !!prompt,
    installed,
    updateReady,
    install,
    checking,
    restarting,
    updateNotice,
    checkForUpdates,
    restart,
    reloadOnly,
    version: POS_BUILD_ID,
  };
}

export function PosRestartStatus({ active }: { active: boolean }) {
  const t = usePosCopy();
  return active
    ? createPortal(
        <p role="status" className="sr-only">
          {t("Reloading the POS. Saved sales and your current cart stay on this device.")}
        </p>,
        document.body,
      )
    : null;
}

export function PosUpdates({
  pwa,
  blockedReason,
  onRestart,
  onReloadCurrent,
  online,
  compact = false,
}: {
  pwa: ReturnType<typeof usePosPwa>;
  blockedReason: string;
  onRestart: () => void;
  onReloadCurrent: () => void;
  online: boolean;
  compact?: boolean;
}) {
  const t = usePosCopy();
  return (
    <section
      className={
        compact ? "pos-update no-print" : "pos-install pos-app-updates"
      }
      aria-label={compact ? t("POS update available") : t("POS app updates")}
    >
      <div>
        <h3>{compact ? t("A POS update is ready") : t("App updates")}</h3>
        <p>
          {compact
            ? t("Reload when it suits you. Your current cart and saved sales will be here when you return.")
            : t("Code updates download in the background. They do not change saved sales, receipts, held carts or cash sessions.")}
        </p>
        {!compact ? (
          <small>{t("POS version") + " "} {pwa.version.slice(0, 12)}</small>
        ) : null}
      </div>
      <div className="pos-update-actions">
        {!compact ? (
          <Button
            type="button"
            variant="outline"
            disabled={!online || pwa.checking || pwa.restarting}
            pending={pwa.checking}
            pendingLabel={t("Checking…")}
            onClick={() => void pwa.checkForUpdates()}
          >
            <RefreshCw size={16} />
            {t("Check for updates")}
          </Button>
        ) : null}
        {pwa.updateReady || !compact ? (
          <Button
            type="button"
            variant="default"
            disabled={!!blockedReason || pwa.restarting}
            onClick={onRestart}
          >
            <RefreshCw size={16} /> {" " + t("Reload POS")}
          </Button>
        ) : null}
        {pwa.reloadOnly ? (
          <Button
            type="button"
            variant="outline"
            disabled={!!blockedReason || pwa.restarting}
            onClick={onReloadCurrent}
          >
            {t("Reload this window")}
          </Button>
        ) : null}
      </div>
      {pwa.updateReady && blockedReason ? <p>{t(blockedReason)}</p> : null}
      <StatusMessage tone={pwa.updateNotice?.tone}>
        {compact && pwa.updateNotice?.tone === "info"
          ? null
          : pwa.updateNotice && t(pwa.updateNotice.text)}
      </StatusMessage>
    </section>
  );
}

// Verified against the browser makers' current instructions on 2026-11-02.
// Keep every platform available: capability detection controls the install
// button, while staff choose the instructions matching their actual browser.
const installGuides = [
  {
    title: "iPhone — Safari",
    steps: [
      "Open this POS page in Safari.",
      "Open Share. Depending on your Safari layout, it may be inside Page Menu or More.",
      "Choose Add to Home Screen. Use Edit Actions to add it if it is missing.",
      "Leave Open as Web App on if shown, then tap Add.",
    ],
    href: "https://support.apple.com/en-gb/guide/iphone/iphea86e5236/27/ios/27",
    help: "Apple iPhone installation help",
  },
  {
    title: "iPad — Safari",
    steps: [
      "Open this POS page in Safari.",
      "Open Share, then View More or More if needed, and choose Add to Home Screen.",
      "Leave Open as Web App on if shown, then tap Add.",
    ],
    href: "https://support.apple.com/en-gb/guide/ipad/ipad8f1f7a29/27/ipados/27",
    help: "Apple iPad installation help",
  },
  {
    title: "Android phone or tablet — Chrome",
    steps: [
      "Open this POS page in Chrome.",
      "Open More (three dots) → Install and create shortcut → Install. Some versions show Install app or Add to Home screen → Install.",
      "Choose Install when the menu also offers Create shortcut, then confirm the installation.",
    ],
    href: "https://support.google.com/chrome/answer/9658361?hl=en&co=GENIE.Platform%3DAndroid",
    help: "Chrome Android installation help",
  },
  {
    title: "Computer — Chrome",
    steps: [
      "Open this POS page in Chrome.",
      "Choose the Install icon in the address bar, or More → Cast, save, and share → Install page as app.",
      "Confirm Install. Open {app} from your computer’s app list; pin it for daily use if you wish.",
    ],
    href: "https://support.google.com/chrome/answer/9658361?hl=en&co=GENIE.Platform%3DDesktop",
    help: "Chrome computer installation help",
  },
  {
    title: "Computer — Microsoft Edge",
    steps: [
      "Open this POS page in Microsoft Edge.",
      "Open Settings and more (three dots) → More tools → Apps → Install this site as an app. Some versions put Apps directly in the menu.",
      "Confirm Install. You can pin the app to Start or the taskbar on Windows.",
    ],
    href: "https://support.microsoft.com/en-us/edge/install-manage-or-uninstall-apps-in-microsoft-edge",
    help: "Microsoft Edge installation help",
  },
  {
    title: "Mac — Safari",
    steps: [
      "On macOS Sonoma 14 or later, open this POS page in Safari.",
      "Choose File → Add to Dock, or Share → Add to Dock.",
      "Name it {app}, choose Add, then open it from the Dock.",
    ],
    href: "https://support.apple.com/en-us/104996",
    help: "Safari Mac installation help",
  },
];

export function InstallPos({ pwa }: { pwa: ReturnType<typeof usePosPwa> }) {
  const t = usePosCopy();
  const [error, setError] = useState("");
  return (
    <section className="pos-install" aria-labelledby="pos-install-title">
      <h3 id="pos-install-title">
        {pwa.installed ? t("Shop POS app installed") : t("Install Shop POS")}
      </h3>
      <p>
        {pwa.installed
          ? t("Open this app from your home screen or dock.")
          : t("Add the POS to your home screen, app list or Dock. Install first, then open its icon and prepare online.")}
      </p>
      {pwa.canInstall && !pwa.installed ? (
        <Button
          variant="outline"
          onClick={() => {
            void pwa
              .install()
              .catch(() =>
                setError("Use your browser’s menu to install Shop POS."),
              );
          }}
        >
          <Download size={16} /> {" " + t("Install Shop POS")}
        </Button>
      ) : null}
      {error ? <p role="status">{t(error)}</p> : null}
      {!pwa.installed ? (
        <p>
          {t("Already selling in this browser? Sync its unsent sales here before moving to the installed app. The app may start with separate storage.")}
        </p>
      ) : null}
      <details>
        <summary>
          {pwa.installed
            ? t("Installation & offline help")
            : t("How to install on your device")}
        </summary>
        <p>
          {t("Install this POS page using the same shop address you normally use on this till. Installation is optional; you can also prepare and use the POS in this browser.")}
        </p>
        <div className="pos-install-guides">
          {installGuides.map((guide) => (
            <details key={t(guide.title)}>
              <summary>{t(guide.title)}</summary>
              <ol>
                {guide.steps.map((step) => (
                  <li key={step}>{t(step, { app: brand.pos.shortName })}</li>
                ))}
              </ol>
              <a href={guide.href} target="_blank" rel="noreferrer">
                {t(guide.help)}
              </a>
            </details>
          ))}
        </div>
        <h4>{t("After installing")}</h4>
        <ol>
          <li>{t("Open") + " "} {brand.pos.shortName} {" " + t("from its new icon while you are online.")}</li>
          <li>
            {t("In Setup, choose Sign in & prepare offline, or Prepare this POS if already signed in. Wait for preparation to finish and open a cash session if asked.")}
          </li>
          <li>
            {t("Reopen the app without internet to check that your prepared POS loads, then reconnect before starting your shift.")}
          </li>
        </ol>
        <p>
          {t("Some devices keep the installed app separate from browser tabs. If you already sell in this browser, sync its unsent sales before moving to the installed app. Prepare again inside the installed app.")}
        </p>
        <details>
          <summary>{t("Can’t find the install option?")}</summary>
          <p>
            {t("Use a normal browser window, outside private or incognito mode. If this page opened inside another app, copy its address into Safari, Chrome or Edge and follow the matching steps above. Menu names can vary with browser versions and device settings.")}
          </p>
          <p>
            {t("If the icon opens an ordinary browser tab, check the Install or Open as Web App option in your device’s instructions. You can keep using the prepared browser POS while you ask a manager for help.")}
          </p>
        </details>
        <p>
          {t("Sync or export unsent sales before clearing browser data or removing the app. Do not clear storage to make the install option appear.")}
        </p>
      </details>
    </section>
  );
}

export type Preparation = {
  step: number;
  label: string;
  detail?: string;
  started: number;
  failed?: boolean;
};
export function PreparationProgress({ progress }: { progress: Preparation }) {
  const t = usePosCopy();
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    const tick = () =>
      setElapsed(Math.floor((Date.now() - progress.started) / 1000));
    tick();
    if (progress.failed || progress.step === 5) return;
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [progress.started, progress.failed, progress.step]);
  return (
    <div
      className="preparation-progress"
      aria-busy={!progress.failed && progress.step < 5}
    >
      <div className="preparation-label">
        <strong id="preparation-label">
          {progress.failed ? t("Preparation paused") : t(progress.label)}
        </strong>
        <span>{elapsed}s</span>
      </div>
      <progress
        aria-labelledby="preparation-label"
        aria-valuetext={t("Step {step} of 5: {label}", { step: progress.step, label: t(progress.label) })}
        max={5}
        value={progress.step === 5 ? 5 : progress.step - 1}
      />
      <p role="status" aria-live="polite">
        {t("Step {step} of 5", { step: progress.step })}
        {progress.detail ? ` · ${t(progress.detail)}` : ""}
      </p>
      {elapsed >= 10 && !progress.failed && progress.step < 5 ? (
        <p className="muted">
          {t("Keep this window open. This step may take longer on a slow connection.")}
        </p>
      ) : null}
    </div>
  );
}
import { StatusMessage, type StatusTone } from "@/components/ui/status-message";
