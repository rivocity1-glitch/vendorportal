import { supabase } from "./supabase";

type RivoWebAppId = "vendor" | "admin" | "lane";

type RivoMessagingClient = {
  isSupported: boolean;
  projectId?: string;
  onRegistered: (callback: (fid: string) => void) => () => void;
  onUnregistered: (callback: (fid: string) => void) => () => void;
  onMessage: (callback: (payload: any) => void) => () => void;
  register: (options: { vapidKey: string; serviceWorkerRegistration: ServiceWorkerRegistration }) => Promise<void>;
  unregister: () => Promise<void>;
};

declare global {
  interface Window {
    RIVOCITY_FIREBASE_CONFIG?: Record<string, string>;
    RIVOCITY_FIREBASE_VAPID_KEY?: string;
    RivoFirebaseMessaging?: RivoMessagingClient;
    RivoFirebaseMessagingReady?: Promise<void>;
  }
}

let foregroundMessageUnsubscribe: (() => void) | null = null;
let registrationSubscription: (() => void) | null = null;
let unregistrationSubscription: (() => void) | null = null;
let activeRegistrationKey: string | null = null;
let pendingFidResolve: ((fid: string) => void) | null = null;
let pendingFidReject: ((error: Error) => void) | null = null;
let pendingFidTimer: number | null = null;
let registrationPromise: Promise<boolean> | null = null;

async function getFirebaseMessaging(): Promise<RivoMessagingClient> {
  await window.RivoFirebaseMessagingReady;
  const client = window.RivoFirebaseMessaging;
  const config = window.RIVOCITY_FIREBASE_CONFIG;
  const vapidKey = window.RIVOCITY_FIREBASE_VAPID_KEY;

  if (!client?.isSupported) {
    throw new Error("Firebase Web Messaging is not configured or is unsupported in this browser.");
  }
  if (!config?.apiKey || config.apiKey.startsWith("REPLACE_")
      || !config.messagingSenderId || config.messagingSenderId.startsWith("REPLACE_")
      || !config.appId || config.appId.startsWith("REPLACE_")
      || !vapidKey || vapidKey.startsWith("REPLACE_")) {
    throw new Error("Firebase Web Messaging is not configured. Add the Firebase Web App config and VAPID public key.");
  }
  if (client.projectId !== config.projectId) {
    throw new Error("Firebase Messaging initialized with a different project than the configured Vendor Portal.");
  }
  return client;
}

async function persistFid(fid: string, appId: RivoWebAppId, authUserId: string): Promise<void> {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session?.user?.id || session.user.id !== authUserId) {
    throw new Error("The active session changed before the Firebase Installation ID could be saved.");
  }

  const { error } = await supabase.rpc("register_push_device_token", {
    p_app_id: appId,
    p_platform: "web",
    p_token: fid,
    p_identifier_type: "fid",
    p_device_id: navigator.userAgent.slice(0, 240),
  });
  if (error) throw error;
  localStorage.setItem(`rivo-fcm-fid-${appId}`, fid);
}

async function removeFid(fid: string, appId: RivoWebAppId): Promise<void> {
  const { error } = await supabase.rpc("unregister_push_device_token", {
    p_app_id: appId,
    p_token: fid,
  });
  if (error) {
    console.warn("RivoCity could not remove an unregistered Firebase installation:", error.message);
    return;
  }

  if (localStorage.getItem(`rivo-fcm-fid-${appId}`) === fid) {
    localStorage.removeItem(`rivo-fcm-fid-${appId}`);
  }
}

export function registerWebPushForCurrentUser(appId: RivoWebAppId): Promise<boolean> {
  if (registrationPromise) return registrationPromise;
  registrationPromise = performWebPushRegistration(appId).finally(() => {
    registrationPromise = null;
  });
  return registrationPromise;
}

async function performWebPushRegistration(appId: RivoWebAppId): Promise<boolean> {
  if (typeof window === "undefined" || !("Notification" in window)
      || !("serviceWorker" in navigator) || !("PushManager" in window)) {
    throw new Error("This browser does not support Web Push.");
  }

  const { data: { session }, error: sessionError } = await supabase.auth.getSession();
  if (sessionError) throw sessionError;
  if (!session?.user?.id) throw new Error("Sign in before enabling notifications.");

  const authUserId = session.user.id;
  const registrationKey = `${authUserId}:${appId}`;
  const messaging = await getFirebaseMessaging();
  let permission = Notification.permission;
  if (permission !== "granted") permission = await Notification.requestPermission();
  if (permission !== "granted") return false;

  const registration = await navigator.serviceWorker.register("/sw.js", { updateViaCache: "none" });
  await navigator.serviceWorker.ready;

  const fidPromise = new Promise<string>((resolve, reject) => {
    pendingFidResolve = resolve;
    pendingFidReject = reject;
    pendingFidTimer = window.setTimeout(() => {
      pendingFidResolve = null;
      pendingFidReject = null;
      pendingFidTimer = null;
      reject(new Error("Firebase registration did not return an installation ID within 20 seconds. Check Firebase project/VAPID configuration and browser network errors."));
    }, 20000);
  });

  if (activeRegistrationKey !== registrationKey) {
    registrationSubscription?.();
    unregistrationSubscription?.();
    activeRegistrationKey = registrationKey;

    registrationSubscription = messaging.onRegistered((fid) => {
      void persistFid(fid, appId, authUserId).then(() => {
        pendingFidResolve?.(fid);
        pendingFidResolve = null;
        pendingFidReject = null;
        if (pendingFidTimer !== null) window.clearTimeout(pendingFidTimer);
        pendingFidTimer = null;
      }).catch((error: unknown) => {
        const registrationError = error instanceof Error ? error : new Error("Unable to save Firebase Installation ID.");
        pendingFidReject?.(registrationError);
        pendingFidResolve = null;
        pendingFidReject = null;
        if (pendingFidTimer !== null) window.clearTimeout(pendingFidTimer);
        pendingFidTimer = null;
      });
    });

    unregistrationSubscription = messaging.onUnregistered((fid) => {
      void removeFid(fid, appId);
    });
  }

  try {
    await messaging.register({
      vapidKey: window.RIVOCITY_FIREBASE_VAPID_KEY!,
      serviceWorkerRegistration: registration,
    });
    await fidPromise;
  } catch (error) {
    if (pendingFidTimer !== null) window.clearTimeout(pendingFidTimer);
    pendingFidResolve = null;
    pendingFidReject = null;
    pendingFidTimer = null;
    throw error;
  }

  foregroundMessageUnsubscribe?.();
  foregroundMessageUnsubscribe = messaging.onMessage((payload: any) => {
    const data = payload?.data || {};
    const title = data.title || "RivoCity";
    const body = data.body || "You have a new notification.";
    if (Notification.permission !== "granted") return;
    const notification = new Notification(title, {
      body,
      icon: "/pwa-icon.svg",
      data: { action_url: data.action_url || "/" },
    });
    notification.onclick = () => {
      window.focus();
      if (data.action_url) {
        const target = new URL(data.action_url, window.location.origin);
        if (target.origin === window.location.origin) window.location.assign(target.href);
      }
      notification.close();
    };
  });

  return true;
}

export async function unregisterWebPushForCurrentUser(appId: RivoWebAppId): Promise<void> {
  if (typeof window === "undefined" || !("localStorage" in window)) return;
  const fid = localStorage.getItem(`rivo-fcm-fid-${appId}`);
  const messaging = await getFirebaseMessaging();

  await messaging.unregister();
  if (fid) await removeFid(fid, appId);

  foregroundMessageUnsubscribe?.();
  foregroundMessageUnsubscribe = null;
  registrationSubscription?.();
  registrationSubscription = null;
  unregistrationSubscription?.();
  unregistrationSubscription = null;
  activeRegistrationKey = null;
}
