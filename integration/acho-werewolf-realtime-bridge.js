/**
 * Acho Werewolf Realtime Bridge
 * Isolated integration adapter. Does not modify the V3.2 source or production UI.
 * Requires @supabase/supabase-js v2 UMD global (window.supabase).
 */
(function (root) {
  "use strict";
  const DEFAULT_URL = "https://jpbznjuurickjydzdepg.supabase.co";
  const FUNCTIONS = ["acho-werewolf-state"];
  const sha256 = async (value) => {
    const bytes = new TextEncoder().encode(value);
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
  };
  class AchoWerewolfRealtimeBridge {
    constructor(options) {
      if (!options || !options.supabase) throw new Error("supabase client is required");
      this.client = options.supabase;
      this.url = (options.url || DEFAULT_URL).replace(/\/$/, "");
      this.apiKey = options.apiKey || "";
      this.roomCode = String(options.roomCode || "");
      this.mode = options.mode;
      this.hostToken = options.hostToken || "";
      this.playerToken = options.playerToken || "";
      this.screenTopic = options.screenTopic || "";
      this.onEvent = options.onEvent || (() => {});
      this.onStatus = options.onStatus || (() => {});
      this.onResync = options.onResync || (() => {});
      this.channel = null;
      this.lastEventId = 0;
      this.closed = false;
      this._seen = new Set();
    }
    async _state() {
      const body = { roomCode: this.roomCode, mode: this.mode };
      if (this.mode === "host") body.hostToken = this.hostToken;
      if (this.mode === "player") body.playerToken = this.playerToken;
      if (this.mode === "screen") body.screenTopic = this.screenTopic;
      const response = await fetch(this.url + "/functions/v1/acho-werewolf-state", {
        method: "POST",
        headers: { "Content-Type": "application/json", "apikey": this.apiKey },
        body: JSON.stringify(body),
        cache: "no-store"
      });
      const data = await response.json();
      if (!response.ok || !data.ok) throw new Error(data.error || "state_read_failed");
      return data;
    }
    async _topic() {
      if (this.mode === "host") return (await this._state()).hostState?.room?.hostTopic || this.hostTopic;
      if (this.mode === "screen") return this.screenTopic;
      if (this.mode === "player") return "wwp_" + await sha256(this.playerToken);
      throw new Error("invalid_client_mode");
    }
    async connect() {
      if (!/^\d{6}$/.test(this.roomCode)) throw new Error("invalid_room_code");
      if (!["host", "player", "screen"].includes(this.mode)) throw new Error("invalid_client_mode");
      if (this.mode === "host" && !this.hostToken) throw new Error("missing_host_token");
      if (this.mode === "player" && !this.playerToken) throw new Error("missing_player_token");
      if (this.mode === "screen" && !this.screenTopic) throw new Error("missing_screen_topic");
      this.closed = false;
      const initialState = await this._state();
      let topic;
      if (this.mode === "host") {
        topic = initialState.hostTopic || initialState.hostState?.room?.hostTopic;
        if (!topic) throw new Error("host_topic_missing_from_state_response");
      } else if (this.mode === "screen") topic = this.screenTopic;
      else topic = "wwp_" + await sha256(this.playerToken);
      this.channel = this.client.channel(topic, { config: { broadcast: { self: false, ack: true } } });
      this.channel.on("broadcast", { event: "*" }, message => this._receive(message));
      this.channel.subscribe(async status => {
        this.onStatus(status);
        if (status === "SUBSCRIBED" && !this.closed) {
          try {
            const snapshot = await this._state();
            this.onResync(snapshot);
          } catch (error) {
            this.onStatus("RESYNC_ERROR", error);
          }
        }
      });
      return initialState;
    }
    _receive(message) {
      const item = message?.payload || {};
      const id = Number(item.id || 0);
      if (id && (id <= this.lastEventId || this._seen.has(id))) return;
      if (id) {
        this._seen.add(id);
        this.lastEventId = Math.max(this.lastEventId, id);
        if (this._seen.size > 500) this._seen.delete(this._seen.values().next().value);
      }
      this.onEvent({ id, type: message.event || item.type || "event", audience: item.audience, payload: item.payload || item });
    }
    async refresh() {
      const snapshot = await this._state();
      this.onResync(snapshot);
      return snapshot;
    }
    async disconnect() {
      this.closed = true;
      if (this.channel) await this.client.removeChannel(this.channel);
      this.channel = null;
      this.onStatus("CLOSED");
    }
  }
  root.AchoWerewolfRealtimeBridge = AchoWerewolfRealtimeBridge;
})(typeof window !== "undefined" ? window : globalThis);
