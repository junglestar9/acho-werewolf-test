export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "17.1"
  }
  public: {
    Tables: {
      acho_admin_config: {
        Row: {
          bootstrap_hash: string | null
          created_at: string
          id: boolean
          initialized_at: string | null
          password_hash: string | null
          password_salt: string | null
          recovery_expires_at: string | null
          recovery_token_hash: string | null
        }
        ComputedFields: never
        Insert: {
          bootstrap_hash?: string | null
          created_at?: string
          id?: boolean
          initialized_at?: string | null
          password_hash?: string | null
          password_salt?: string | null
          recovery_expires_at?: string | null
          recovery_token_hash?: string | null
        }
        Update: {
          bootstrap_hash?: string | null
          created_at?: string
          id?: boolean
          initialized_at?: string | null
          password_hash?: string | null
          password_salt?: string | null
          recovery_expires_at?: string | null
          recovery_token_hash?: string | null
        }
        Relationships: []
      }
      acho_admin_sessions: {
        Row: {
          created_at: string
          expires_at: string
          token_hash: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          expires_at: string
          token_hash: string
        }
        Update: {
          created_at?: string
          expires_at?: string
          token_hash?: string
        }
        Relationships: []
      }
      acho_awakening_skills: {
        Row: {
          created_at: string
          description: string
          enabled: boolean
          id: string
          image_url: string | null
          name: string
          rules_json: NonNullable<Json>
          skill_code: string
          sort_order: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          description?: string
          enabled?: boolean
          id?: string
          image_url?: string | null
          name: string
          rules_json?: NonNullable<Json>
          skill_code: string
          sort_order?: number
          updated_at?: string
        }
        Update: {
          created_at?: string
          description?: string
          enabled?: boolean
          id?: string
          image_url?: string | null
          name?: string
          rules_json?: NonNullable<Json>
          skill_code?: string
          sort_order?: number
          updated_at?: string
        }
        Relationships: []
      }
      acho_conflict_rules: {
        Row: {
          conflict_type: string
          created_at: string
          enabled: boolean
          id: string
          item_a: string
          item_b: string
          priority_note: string
          resolution: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          conflict_type: string
          created_at?: string
          enabled?: boolean
          id?: string
          item_a: string
          item_b: string
          priority_note?: string
          resolution?: string
          updated_at?: string
        }
        Update: {
          conflict_type?: string
          created_at?: string
          enabled?: boolean
          id?: string
          item_a?: string
          item_b?: string
          priority_note?: string
          resolution?: string
          updated_at?: string
        }
        Relationships: []
      }
      acho_effect_card_trigger_rules: {
        Row: {
          allow_effect: boolean
          decided_at: string
          effect_card_id: string
          id: string
          trigger_key: string
          trigger_label: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          allow_effect: boolean
          decided_at?: string
          effect_card_id: string
          id?: string
          trigger_key: string
          trigger_label?: string
          updated_at?: string
        }
        Update: {
          allow_effect?: boolean
          decided_at?: string
          effect_card_id?: string
          id?: string
          trigger_key?: string
          trigger_label?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "acho_effect_card_trigger_rules_effect_card_id_fkey"
            columns: ["effect_card_id"]
            isOneToOne: false
            referencedRelation: "acho_effect_cards"
            referencedColumns: ["id"]
          },
        ]
      }
      acho_effect_cards: {
        Row: {
          allow_duplicate: boolean
          card_code: string
          created_at: string
          effect_text: string
          enabled: boolean
          id: string
          image_url: string | null
          name: string
          sort_order: number
          updated_at: string
          usage_condition: string
          usage_limit: number
        }
        ComputedFields: never
        Insert: {
          allow_duplicate?: boolean
          card_code: string
          created_at?: string
          effect_text?: string
          enabled?: boolean
          id?: string
          image_url?: string | null
          name: string
          sort_order?: number
          updated_at?: string
          usage_condition?: string
          usage_limit?: number
        }
        Update: {
          allow_duplicate?: boolean
          card_code?: string
          created_at?: string
          effect_text?: string
          enabled?: boolean
          id?: string
          image_url?: string | null
          name?: string
          sort_order?: number
          updated_at?: string
          usage_condition?: string
          usage_limit?: number
        }
        Relationships: []
      }
      acho_identity_card_assets: {
        Row: {
          asset_key: string
          asset_type: string
          created_at: string
          display_name: string
          enabled: boolean
          faction_key: string | null
          id: string
          image_url: string
          role_key: string | null
          sort_order: number
          storage_path: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          asset_key: string
          asset_type: string
          created_at?: string
          display_name?: string
          enabled?: boolean
          faction_key?: string | null
          id?: string
          image_url: string
          role_key?: string | null
          sort_order?: number
          storage_path?: string | null
          updated_at?: string
        }
        Update: {
          asset_key?: string
          asset_type?: string
          created_at?: string
          display_name?: string
          enabled?: boolean
          faction_key?: string | null
          id?: string
          image_url?: string
          role_key?: string | null
          sort_order?: number
          storage_path?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      acho_room_creation_codes: {
        Row: {
          code_hash: string
          created_at: string
          id: string
          last_used_at: string | null
          name: string
          status: string
          use_count: number
        }
        ComputedFields: never
        Insert: {
          code_hash: string
          created_at?: string
          id?: string
          last_used_at?: string | null
          name: string
          status?: string
          use_count?: number
        }
        Update: {
          code_hash?: string
          created_at?: string
          id?: string
          last_used_at?: string | null
          name?: string
          status?: string
          use_count?: number
        }
        Relationships: []
      }
      ww_events: {
        Row: {
          audience: string
          created_at: string
          event_type: string
          id: number
          payload: NonNullable<Json>
          recipient_player_id: string | null
          room_id: string
        }
        ComputedFields: never
        Insert: {
          audience: string
          created_at?: string
          event_type: string
          id?: never
          payload?: NonNullable<Json>
          recipient_player_id?: string | null
          room_id: string
        }
        Update: {
          audience?: string
          created_at?: string
          event_type?: string
          id?: never
          payload?: NonNullable<Json>
          recipient_player_id?: string | null
          room_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "ww_events_recipient_player_id_fkey"
            columns: ["recipient_player_id"]
            isOneToOne: false
            referencedRelation: "ww_players"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ww_events_room_id_fkey"
            columns: ["room_id"]
            isOneToOne: false
            referencedRelation: "ww_rooms"
            referencedColumns: ["id"]
          },
        ]
      }
      ww_host_action_logs: {
        Row: {
          action: string
          actor_label: string
          actor_slot: number | null
          created_at: string
          details: NonNullable<Json>
          error_code: string | null
          host_session_id: string | null
          id: number
          result: string
          room_id: string
          target: string | null
        }
        ComputedFields: never
        Insert: {
          action: string
          actor_label: string
          actor_slot?: number | null
          created_at?: string
          details?: NonNullable<Json>
          error_code?: string | null
          host_session_id?: string | null
          id?: never
          result?: string
          room_id: string
          target?: string | null
        }
        Update: {
          action?: string
          actor_label?: string
          actor_slot?: number | null
          created_at?: string
          details?: NonNullable<Json>
          error_code?: string | null
          host_session_id?: string | null
          id?: never
          result?: string
          room_id?: string
          target?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "ww_host_action_logs_host_session_id_fkey"
            columns: ["host_session_id"]
            isOneToOne: false
            referencedRelation: "ww_host_sessions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ww_host_action_logs_room_id_fkey"
            columns: ["room_id"]
            isOneToOne: false
            referencedRelation: "ww_rooms"
            referencedColumns: ["id"]
          },
        ]
      }
      ww_host_sessions: {
        Row: {
          created_at: string
          device_id: string
          id: string
          last_seen_at: string
          released_at: string | null
          room_id: string
          session_token_hash: string
          slot: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          device_id: string
          id?: string
          last_seen_at?: string
          released_at?: string | null
          room_id: string
          session_token_hash: string
          slot: number
        }
        Update: {
          created_at?: string
          device_id?: string
          id?: string
          last_seen_at?: string
          released_at?: string | null
          room_id?: string
          session_token_hash?: string
          slot?: number
        }
        Relationships: [
          {
            foreignKeyName: "ww_host_sessions_room_id_fkey"
            columns: ["room_id"]
            isOneToOne: false
            referencedRelation: "ww_rooms"
            referencedColumns: ["id"]
          },
        ]
      }
      ww_players: {
        Row: {
          created_at: string
          display_name: string
          id: string
          is_alive: boolean
          is_online: boolean
          private_state: NonNullable<Json>
          role: string | null
          room_id: string
          seat: number
          token_hash: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          display_name: string
          id?: string
          is_alive?: boolean
          is_online?: boolean
          private_state?: NonNullable<Json>
          role?: string | null
          room_id: string
          seat: number
          token_hash: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          display_name?: string
          id?: string
          is_alive?: boolean
          is_online?: boolean
          private_state?: NonNullable<Json>
          role?: string | null
          room_id?: string
          seat?: number
          token_hash?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "ww_players_room_id_fkey"
            columns: ["room_id"]
            isOneToOne: false
            referencedRelation: "ww_rooms"
            referencedColumns: ["id"]
          },
        ]
      }
      ww_rooms: {
        Row: {
          created_at: string
          deleted_at: string | null
          deleted_by: string | null
          engine_state: NonNullable<Json>
          expires_at: string
          host_state: NonNullable<Json>
          host_token_hash: string
          host_topic: string
          id: string
          max_players: number
          phase: string
          public_state: NonNullable<Json>
          room_code: string
          screen_topic: string
          status: string
          updated_at: string
          version: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          deleted_at?: string | null
          deleted_by?: string | null
          engine_state?: NonNullable<Json>
          expires_at?: string
          host_state?: NonNullable<Json>
          host_token_hash: string
          host_topic: string
          id?: string
          max_players?: number
          phase?: string
          public_state?: NonNullable<Json>
          room_code: string
          screen_topic: string
          status?: string
          updated_at?: string
          version?: number
        }
        Update: {
          created_at?: string
          deleted_at?: string | null
          deleted_by?: string | null
          engine_state?: NonNullable<Json>
          expires_at?: string
          host_state?: NonNullable<Json>
          host_token_hash?: string
          host_topic?: string
          id?: string
          max_players?: number
          phase?: string
          public_state?: NonNullable<Json>
          room_code?: string
          screen_topic?: string
          status?: string
          updated_at?: string
          version?: number
        }
        Relationships: []
      }
      ww_wolf_chat: {
        Row: {
          created_at: string
          id: number
          message: string
          player_id: string | null
          room_id: string
          seat: number
          sender_name: string
          sender_type: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: never
          message: string
          player_id?: string | null
          room_id: string
          seat: number
          sender_name: string
          sender_type?: string
        }
        Update: {
          created_at?: string
          id?: never
          message?: string
          player_id?: string | null
          room_id?: string
          seat?: number
          sender_name?: string
          sender_type?: string
        }
        Relationships: [
          {
            foreignKeyName: "ww_wolf_chat_player_id_fkey"
            columns: ["player_id"]
            isOneToOne: false
            referencedRelation: "ww_players"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ww_wolf_chat_room_id_fkey"
            columns: ["room_id"]
            isOneToOne: false
            referencedRelation: "ww_rooms"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      ww_claim_host_session: {
        Args: {
          p_device_id: string
          p_room_id: string
          p_session_token_hash: string
        }
        Returns: Json
      }
      ww_commit_effect_card_settlement_atomic: {
        Args: {
          p_count_usage?: boolean
          p_engine_state: Json
          p_events?: Json
          p_expected_version: number
          p_host_state: Json
          p_phase: string
          p_player_updates?: Json
          p_public_state: Json
          p_room_id: string
          p_status: string
          p_usage_id?: string
          p_usage_kind?: string
          p_usage_player_id?: string
        }
        Returns: Json
      }
      ww_commit_game_state: {
        Args: {
          p_engine_state: Json
          p_events?: Json
          p_expected_version: number
          p_host_state: Json
          p_phase: string
          p_player_updates?: Json
          p_public_state: Json
          p_room_id: string
          p_status: string
        }
        Returns: number
      }
      ww_commit_room_state: {
        Args: {
          p_engine_state: Json
          p_expected_version: number
          p_host_state: Json
          p_phase: string
          p_public_state: Json
          p_room_id: string
          p_status: string
        }
        Returns: number
      }
      ww_confirm_opening_victory_atomic: {
        Args: {
          p_engine_state: Json
          p_events?: Json
          p_expected_room_version: number
          p_host_state: Json
          p_public_state: Json
          p_room_id: string
          p_win_reason: string
          p_winner: string
        }
        Returns: Json
      }
      ww_kick_and_compact_players: {
        Args: { p_player_id: string; p_room_id: string }
        Returns: undefined
      }
      ww_reconcile_waiting_room_players: {
        Args: { p_room_id: string }
        Returns: Json
      }
      ww_release_host_session: {
        Args: { p_room_id: string; p_session_token_hash: string }
        Returns: boolean
      }
      ww_remove_player_from_room: {
        Args: { p_player_id: string; p_room_id: string }
        Returns: {
          new_version: number
          remaining_players: number
          removed_name: string
          removed_seat: number
        }[]
      }
      ww_replace_player: {
        Args: {
          p_display_name: string
          p_engine_state: Json
          p_expected_version: number
          p_host_state: Json
          p_player_id: string
          p_private_state: Json
          p_public_state: Json
          p_room_id: string
          p_token_hash: string
        }
        Returns: number
      }
      ww_resolve_effect_card_approval_atomic:
        | {
            Args: {
              p_card_id: string
              p_card_name: string
              p_engine_state: Json
              p_expected_version: number
              p_host_state: Json
              p_phase: string
              p_player_id: string
              p_private_state_base: Json
              p_public_state: Json
              p_request_id: string
              p_requested_allow: boolean
              p_room_id: string
              p_status: string
              p_trigger_key: string
              p_trigger_label: string
            }
            Returns: Json
          }
        | {
            Args: {
              p_card_id: string
              p_card_name: string
              p_engine_state: Json
              p_expected_version: number
              p_host_state: Json
              p_phase: string
              p_player_id: string
              p_private_state_base: Json
              p_public_state: Json
              p_request_id: string
              p_requested_allow: boolean
              p_room_id: string
              p_status: string
              p_trigger_key: string
              p_trigger_label: string
              p_usage_id?: string
              p_usage_kind?: string
            }
            Returns: Json
          }
      ww_scrub_departed_player_json: {
        Args: {
          p_parent_key?: string
          p_player_id: string
          p_removed_seat: number
          p_value: Json
        }
        Returns: Json
      }
      ww_swap_player_seats: {
        Args: {
          p_player_a: string
          p_player_b: string
          p_room_id: string
          p_to_a: number
          p_to_b: number
        }
        Returns: undefined
      }
      ww_update_player_avatar:
        | {
            Args: {
              p_avatar: string
              p_expected_token_hash: string
              p_player_id: string
              p_room_id: string
            }
            Returns: boolean
          }
        | {
            Args: {
              p_avatar: string
              p_custom_avatar: string
              p_expected_token_hash: string
              p_player_id: string
              p_room_id: string
            }
            Returns: boolean
          }
      ww_update_player_avatar_v2: {
        Args: {
          p_avatar: string
          p_expected_token_hash: string
          p_player_id: string
          p_room_id: string
          p_save_custom_avatar?: boolean
        }
        Returns: boolean
      }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {},
  },
} as const
