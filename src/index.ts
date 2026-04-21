// FlyPush Web SDK — VAPID-based browser push notifications

import { HttpClient, FlyPushError } from "./client.js";

export { FlyPushError };

const DEFAULT_BASE_URL = "https://api.flypush.io";
const DEFAULT_SW_PATH = "/flypush-sw.js";
const STORAGE_KEY = "fp_device_id";

export interface FlyPushInitOptions {
  apiKey: string;
  vapidPublicKey: string;
  baseUrl?: string;
  serviceWorkerPath?: string;
}

interface RegisterRequest {
  platform: "WEB";
  token: string;
  userId?: string;
  tags?: string[];
  metadata?: Record<string, unknown>;
}

interface RegisterResponse {
  id: string;
}

export class FlyPush {
  private readonly http: HttpClient;
  private readonly vapidPublicKey: string;
  private readonly swPath: string;
  private deviceId: string | null = null;
  private userId?: string;
  private tags: string[] = [];
  private messageHandler: ((msg: PushMessage) => void) | null = null;
  private swMessageListener: ((e: MessageEvent) => void) | null = null;

  constructor(private readonly opts: FlyPushInitOptions) {
    this.http = new HttpClient(
      opts.apiKey,
      (opts.baseUrl ?? DEFAULT_BASE_URL).replace(/\/$/, "")
    );
    this.vapidPublicKey = opts.vapidPublicKey;
    this.swPath = opts.serviceWorkerPath ?? DEFAULT_SW_PATH;
    this.deviceId = localStorage.getItem(STORAGE_KEY);
  }

  /**
   * Register the service worker. Call once at app startup.
   * Does not request permission — call requestPermission() separately.
   */
  async init(): Promise<void> {
    if (!("serviceWorker" in navigator)) {
      throw new Error("FlyPush: service workers not supported in this browser");
    }
    await navigator.serviceWorker.register(this.swPath);

    // Wire up the foreground message listener if a handler was already set
    if (this.messageHandler) {
      this._attachSwListener();
    }
  }

  /**
   * Register a callback for push messages received while the tab is focused.
   * The service worker routes the push to this handler instead of showing
   * a system notification when the page is in the foreground.
   */
  onMessage(handler: (msg: PushMessage) => void): void {
    this.messageHandler = handler;
    this._attachSwListener();
  }

  private _attachSwListener(): void {
    if (!("serviceWorker" in navigator) || !this.messageHandler) return;

    // Remove previous listener if any
    if (this.swMessageListener) {
      navigator.serviceWorker.removeEventListener("message", this.swMessageListener);
    }

    this.swMessageListener = (event: MessageEvent) => {
      if (event.data?.type === "FP_MESSAGE" && this.messageHandler) {
        this.messageHandler(event.data.notification as PushMessage);
      }
    };

    navigator.serviceWorker.addEventListener("message", this.swMessageListener);
  }

  /**
   * Request notification permission, subscribe to push, and register the
   * subscription with FlyPush. Returns the device ID.
   */
  async requestPermission(): Promise<string> {
    const permission = await Notification.requestPermission();
    if (permission !== "granted") {
      throw new FlyPushError(403, "PERMISSION_DENIED", "Notification permission denied");
    }

    const reg = await navigator.serviceWorker.ready;
    const subscription = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(this.vapidPublicKey) as BufferSource,
    });

    const body: RegisterRequest = {
      platform: "WEB",
      token: JSON.stringify(subscription.toJSON()),
      userId: this.userId,
      tags: this.tags,
      metadata: {
        endpoint: subscription.endpoint,
        expirationTime: subscription.expirationTime,
      },
    };

    const res = await this.http.post<RegisterResponse>("/v1/devices/register", body);
    this.deviceId = res.id;
    localStorage.setItem(STORAGE_KEY, res.id);
    return res.id;
  }

  setUserId(id: string): void {
    this.userId = id;
    if (this.deviceId) {
      this.http
        .put(`/v1/devices/${this.deviceId}`, { userId: id })
        .catch(() => { /* fire-and-forget */ });
    }
  }

  setTags(tags: string[]): void {
    this.tags = tags;
    if (this.deviceId) {
      this.http
        .put(`/v1/devices/${this.deviceId}`, { tags })
        .catch(() => { /* fire-and-forget */ });
    }
  }

  subscribe(topic: string): Promise<void> {
    if (!this.deviceId) return Promise.resolve();
    return this.http.post(`/v1/devices/${this.deviceId}/subscribe`, { topic });
  }

  unsubscribe(topic: string): Promise<void> {
    if (!this.deviceId) return Promise.resolve();
    return this.http.post(`/v1/devices/${this.deviceId}/unsubscribe`, { topic });
  }

  async unregister(): Promise<void> {
    if (!this.deviceId) return;
    await this.http.delete(`/v1/devices/${this.deviceId}`);
    this.deviceId = null;
    localStorage.removeItem(STORAGE_KEY);

    // Also unsubscribe from browser push
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    await sub?.unsubscribe();
  }

  /**
   * Fetch messages queued while the browser was closed or push was blocked.
   * Call on page load to catch any missed notifications.
   * Messages are consumed — each call returns only new messages.
   */
  async fetchMessages(): Promise<PushMessage[]> {
    if (!this.deviceId) return [];
    const res = await this.http.get<{ messages: PushMessage[]; count: number }>(
      `/v1/devices/${this.deviceId}/messages`
    );
    return res.messages;
  }
}

export interface PushMessage {
  notificationId: string;
  title: string;
  body: string;
  imageUrl?: string;
  data?: Record<string, unknown>;
}

// VAPID public key is URL-safe base64 — convert to Uint8Array for pushManager
function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(base64);
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
}
