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
    PostgrestVersion: "14.17"
  }
  public: {
    Tables: {
      announcements: {
        Row: {
          audience: Database["public"]["Enums"]["announcement_audience"]
          body: string
          branch_id: string | null
          channel: Database["public"]["Enums"]["notification_channel"]
          created_at: string
          created_by: string | null
          expired_max_days: number | null
          expired_min_days: number | null
          id: string
          member_statuses: Database["public"]["Enums"]["member_status"][] | null
          org_id: string
          request_id: string | null
          scheduled_for: string
          status: Database["public"]["Enums"]["announcement_status"]
          title: string
          updated_at: string
          visitor_days: number | null
        }
        Insert: {
          audience: Database["public"]["Enums"]["announcement_audience"]
          body: string
          branch_id?: string | null
          channel?: Database["public"]["Enums"]["notification_channel"]
          created_at?: string
          created_by?: string | null
          expired_max_days?: number | null
          expired_min_days?: number | null
          id?: string
          member_statuses?:
            | Database["public"]["Enums"]["member_status"][]
            | null
          org_id: string
          request_id?: string | null
          scheduled_for?: string
          status?: Database["public"]["Enums"]["announcement_status"]
          title: string
          updated_at?: string
          visitor_days?: number | null
        }
        Update: {
          audience?: Database["public"]["Enums"]["announcement_audience"]
          body?: string
          branch_id?: string | null
          channel?: Database["public"]["Enums"]["notification_channel"]
          created_at?: string
          created_by?: string | null
          expired_max_days?: number | null
          expired_min_days?: number | null
          id?: string
          member_statuses?:
            | Database["public"]["Enums"]["member_status"][]
            | null
          org_id?: string
          request_id?: string | null
          scheduled_for?: string
          status?: Database["public"]["Enums"]["announcement_status"]
          title?: string
          updated_at?: string
          visitor_days?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "announcements_branch_id_fkey"
            columns: ["branch_id", "org_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "announcements_created_by_fkey"
            columns: ["created_by", "org_id"]
            isOneToOne: false
            referencedRelation: "staff"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "announcements_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "orgs"
            referencedColumns: ["id"]
          },
        ]
      }
      attendance: {
        Row: {
          attended_on: string
          branch_id: string
          checked_in_at: string
          checked_in_by: string | null
          checked_out_at: string | null
          created_at: string
          days_to_expiry_at_checkin: number | null
          device_id: string | null
          due_paisa_at_checkin: number
          id: string
          is_override: boolean
          member_id: string
          membership_id: string | null
          membership_status_at_checkin:
            | Database["public"]["Enums"]["membership_status"]
            | null
          method: Database["public"]["Enums"]["attendance_method"]
          notes: string | null
          org_id: string
          override_reason: string | null
          updated_at: string
        }
        Insert: {
          attended_on: string
          branch_id: string
          checked_in_at?: string
          checked_in_by?: string | null
          checked_out_at?: string | null
          created_at?: string
          days_to_expiry_at_checkin?: number | null
          device_id?: string | null
          due_paisa_at_checkin?: number
          id?: string
          is_override?: boolean
          member_id: string
          membership_id?: string | null
          membership_status_at_checkin?:
            | Database["public"]["Enums"]["membership_status"]
            | null
          method?: Database["public"]["Enums"]["attendance_method"]
          notes?: string | null
          org_id: string
          override_reason?: string | null
          updated_at?: string
        }
        Update: {
          attended_on?: string
          branch_id?: string
          checked_in_at?: string
          checked_in_by?: string | null
          checked_out_at?: string | null
          created_at?: string
          days_to_expiry_at_checkin?: number | null
          device_id?: string | null
          due_paisa_at_checkin?: number
          id?: string
          is_override?: boolean
          member_id?: string
          membership_id?: string | null
          membership_status_at_checkin?:
            | Database["public"]["Enums"]["membership_status"]
            | null
          method?: Database["public"]["Enums"]["attendance_method"]
          notes?: string | null
          org_id?: string
          override_reason?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "attendance_branch_fkey"
            columns: ["branch_id", "org_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "attendance_checked_in_by_fkey"
            columns: ["checked_in_by", "org_id"]
            isOneToOne: false
            referencedRelation: "staff"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "attendance_device_fkey"
            columns: ["device_id", "org_id"]
            isOneToOne: false
            referencedRelation: "devices"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "attendance_member_fkey"
            columns: ["member_id", "org_id"]
            isOneToOne: false
            referencedRelation: "member_overview"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "attendance_member_fkey"
            columns: ["member_id", "org_id"]
            isOneToOne: false
            referencedRelation: "members"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "attendance_membership_fkey"
            columns: ["membership_id", "org_id"]
            isOneToOne: false
            referencedRelation: "memberships"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "attendance_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "orgs"
            referencedColumns: ["id"]
          },
        ]
      }
      audit_log: {
        Row: {
          action: string
          actor_auth_user_id: string | null
          actor_staff_id: string | null
          after: Json | null
          before: Json | null
          branch_id: string | null
          created_at: string
          entity: string
          entity_id: string | null
          id: number
          org_id: string
        }
        Insert: {
          action: string
          actor_auth_user_id?: string | null
          actor_staff_id?: string | null
          after?: Json | null
          before?: Json | null
          branch_id?: string | null
          created_at?: string
          entity: string
          entity_id?: string | null
          id?: never
          org_id: string
        }
        Update: {
          action?: string
          actor_auth_user_id?: string | null
          actor_staff_id?: string | null
          after?: Json | null
          before?: Json | null
          branch_id?: string | null
          created_at?: string
          entity?: string
          entity_id?: string | null
          id?: never
          org_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "audit_log_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "orgs"
            referencedColumns: ["id"]
          },
        ]
      }
      branches: {
        Row: {
          address: string | null
          closes_at: string | null
          created_at: string
          id: string
          name: string
          opens_at: string | null
          org_id: string
          phone: string | null
          settings: Json
          status: Database["public"]["Enums"]["branch_status"]
          updated_at: string
        }
        Insert: {
          address?: string | null
          closes_at?: string | null
          created_at?: string
          id?: string
          name: string
          opens_at?: string | null
          org_id: string
          phone?: string | null
          settings?: Json
          status?: Database["public"]["Enums"]["branch_status"]
          updated_at?: string
        }
        Update: {
          address?: string | null
          closes_at?: string | null
          created_at?: string
          id?: string
          name?: string
          opens_at?: string | null
          org_id?: string
          phone?: string | null
          settings?: Json
          status?: Database["public"]["Enums"]["branch_status"]
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "branches_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "orgs"
            referencedColumns: ["id"]
          },
        ]
      }
      card_batches: {
        Row: {
          created_at: string
          created_by: string | null
          design_id: string | null
          from_no: number
          id: string
          org_id: string
          to_no: number
        }
        Insert: {
          created_at?: string
          created_by?: string | null
          design_id?: string | null
          from_no: number
          id?: string
          org_id: string
          to_no: number
        }
        Update: {
          created_at?: string
          created_by?: string | null
          design_id?: string | null
          from_no?: number
          id?: string
          org_id?: string
          to_no?: number
        }
        Relationships: [
          {
            foreignKeyName: "card_batches_created_by_fkey"
            columns: ["created_by", "org_id"]
            isOneToOne: false
            referencedRelation: "staff"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "card_batches_design_fkey"
            columns: ["design_id", "org_id"]
            isOneToOne: false
            referencedRelation: "card_designs"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "card_batches_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "orgs"
            referencedColumns: ["id"]
          },
        ]
      }
      card_designs: {
        Row: {
          created_at: string
          created_by: string | null
          height: number
          id: string
          image_path: string
          label_prefix: string
          name: string
          org_id: string
          placement: Json
          updated_at: string
          width: number
        }
        Insert: {
          created_at?: string
          created_by?: string | null
          height: number
          id?: string
          image_path: string
          label_prefix?: string
          name: string
          org_id: string
          placement: Json
          updated_at?: string
          width: number
        }
        Update: {
          created_at?: string
          created_by?: string | null
          height?: number
          id?: string
          image_path?: string
          label_prefix?: string
          name?: string
          org_id?: string
          placement?: Json
          updated_at?: string
          width?: number
        }
        Relationships: [
          {
            foreignKeyName: "card_designs_created_by_fkey"
            columns: ["created_by", "org_id"]
            isOneToOne: false
            referencedRelation: "staff"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "card_designs_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "orgs"
            referencedColumns: ["id"]
          },
        ]
      }
      card_stock: {
        Row: {
          batch_id: string | null
          card_no: number
          card_uid: string | null
          created_at: string
          created_by: string | null
          design_id: string | null
          id: string
          org_id: string
          qr_token: string
          status: Database["public"]["Enums"]["card_stock_status"]
          status_reason: string | null
          updated_at: string
        }
        Insert: {
          batch_id?: string | null
          card_no: number
          card_uid?: string | null
          created_at?: string
          created_by?: string | null
          design_id?: string | null
          id?: string
          org_id: string
          qr_token: string
          status?: Database["public"]["Enums"]["card_stock_status"]
          status_reason?: string | null
          updated_at?: string
        }
        Update: {
          batch_id?: string | null
          card_no?: number
          card_uid?: string | null
          created_at?: string
          created_by?: string | null
          design_id?: string | null
          id?: string
          org_id?: string
          qr_token?: string
          status?: Database["public"]["Enums"]["card_stock_status"]
          status_reason?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "card_stock_batch_fkey"
            columns: ["batch_id", "org_id"]
            isOneToOne: false
            referencedRelation: "card_batches"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "card_stock_created_by_fkey"
            columns: ["created_by", "org_id"]
            isOneToOne: false
            referencedRelation: "staff"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "card_stock_design_fkey"
            columns: ["design_id", "org_id"]
            isOneToOne: false
            referencedRelation: "card_designs"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "card_stock_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "orgs"
            referencedColumns: ["id"]
          },
        ]
      }
      class_bookings: {
        Row: {
          booked_at: string
          branch_id: string
          cancel_reason: string | null
          cancelled_at: string | null
          created_at: string
          id: string
          member_id: string
          org_id: string
          session_id: string
          status: Database["public"]["Enums"]["class_booking_status"]
          updated_at: string
        }
        Insert: {
          booked_at?: string
          branch_id: string
          cancel_reason?: string | null
          cancelled_at?: string | null
          created_at?: string
          id?: string
          member_id: string
          org_id: string
          session_id: string
          status?: Database["public"]["Enums"]["class_booking_status"]
          updated_at?: string
        }
        Update: {
          booked_at?: string
          branch_id?: string
          cancel_reason?: string | null
          cancelled_at?: string | null
          created_at?: string
          id?: string
          member_id?: string
          org_id?: string
          session_id?: string
          status?: Database["public"]["Enums"]["class_booking_status"]
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "class_bookings_branch_fkey"
            columns: ["branch_id", "org_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "class_bookings_member_fkey"
            columns: ["member_id", "org_id"]
            isOneToOne: false
            referencedRelation: "member_overview"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "class_bookings_member_fkey"
            columns: ["member_id", "org_id"]
            isOneToOne: false
            referencedRelation: "members"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "class_bookings_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "orgs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "class_bookings_session_fkey"
            columns: ["session_id", "org_id"]
            isOneToOne: false
            referencedRelation: "class_sessions"
            referencedColumns: ["id", "org_id"]
          },
        ]
      }
      class_sessions: {
        Row: {
          booked_count: number
          branch_id: string
          capacity: number
          class_id: string
          created_at: string
          ends_at: string
          id: string
          org_id: string
          original_starts_at: string | null
          starts_at: string
          status: Database["public"]["Enums"]["class_session_status"]
          trainer_id: string | null
          updated_at: string
        }
        Insert: {
          booked_count?: number
          branch_id: string
          capacity: number
          class_id: string
          created_at?: string
          ends_at: string
          id?: string
          org_id: string
          original_starts_at?: string | null
          starts_at: string
          status?: Database["public"]["Enums"]["class_session_status"]
          trainer_id?: string | null
          updated_at?: string
        }
        Update: {
          booked_count?: number
          branch_id?: string
          capacity?: number
          class_id?: string
          created_at?: string
          ends_at?: string
          id?: string
          org_id?: string
          original_starts_at?: string | null
          starts_at?: string
          status?: Database["public"]["Enums"]["class_session_status"]
          trainer_id?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "class_sessions_branch_fkey"
            columns: ["branch_id", "org_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "class_sessions_class_fkey"
            columns: ["class_id", "org_id"]
            isOneToOne: false
            referencedRelation: "classes"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "class_sessions_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "orgs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "class_sessions_trainer_fkey"
            columns: ["trainer_id", "org_id"]
            isOneToOne: false
            referencedRelation: "staff"
            referencedColumns: ["id", "org_id"]
          },
        ]
      }
      classes: {
        Row: {
          branch_id: string
          capacity: number
          created_at: string
          description: string | null
          id: string
          is_active: boolean
          name: string
          org_id: string
          recurrence: Json
          room: string | null
          trainer_id: string | null
          updated_at: string
        }
        Insert: {
          branch_id: string
          capacity: number
          created_at?: string
          description?: string | null
          id?: string
          is_active?: boolean
          name: string
          org_id: string
          recurrence?: Json
          room?: string | null
          trainer_id?: string | null
          updated_at?: string
        }
        Update: {
          branch_id?: string
          capacity?: number
          created_at?: string
          description?: string | null
          id?: string
          is_active?: boolean
          name?: string
          org_id?: string
          recurrence?: Json
          room?: string | null
          trainer_id?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "classes_branch_fkey"
            columns: ["branch_id", "org_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "classes_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "orgs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "classes_trainer_fkey"
            columns: ["trainer_id", "org_id"]
            isOneToOne: false
            referencedRelation: "staff"
            referencedColumns: ["id", "org_id"]
          },
        ]
      }
      coupon_redemptions: {
        Row: {
          branch_id: string
          code: string
          coupon_id: string
          discount_paisa: number
          id: string
          invoice_id: string
          member_id: string
          membership_id: string
          org_id: string
          redeemed_at: string
          redeemed_by: string | null
          released_at: string | null
        }
        Insert: {
          branch_id: string
          code: string
          coupon_id: string
          discount_paisa: number
          id?: string
          invoice_id: string
          member_id: string
          membership_id: string
          org_id: string
          redeemed_at?: string
          redeemed_by?: string | null
          released_at?: string | null
        }
        Update: {
          branch_id?: string
          code?: string
          coupon_id?: string
          discount_paisa?: number
          id?: string
          invoice_id?: string
          member_id?: string
          membership_id?: string
          org_id?: string
          redeemed_at?: string
          redeemed_by?: string | null
          released_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "coupon_redemptions_branch_fkey"
            columns: ["branch_id", "org_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "coupon_redemptions_coupon_fkey"
            columns: ["coupon_id", "org_id"]
            isOneToOne: false
            referencedRelation: "coupon_overview"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "coupon_redemptions_coupon_fkey"
            columns: ["coupon_id", "org_id"]
            isOneToOne: false
            referencedRelation: "coupons"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "coupon_redemptions_invoice_fkey"
            columns: ["invoice_id", "org_id"]
            isOneToOne: false
            referencedRelation: "invoices"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "coupon_redemptions_member_fkey"
            columns: ["member_id", "org_id"]
            isOneToOne: false
            referencedRelation: "member_overview"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "coupon_redemptions_member_fkey"
            columns: ["member_id", "org_id"]
            isOneToOne: false
            referencedRelation: "members"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "coupon_redemptions_membership_fkey"
            columns: ["membership_id", "org_id"]
            isOneToOne: true
            referencedRelation: "memberships"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "coupon_redemptions_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "orgs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "coupon_redemptions_redeemed_by_fkey"
            columns: ["redeemed_by", "org_id"]
            isOneToOne: false
            referencedRelation: "staff"
            referencedColumns: ["id", "org_id"]
          },
        ]
      }
      coupons: {
        Row: {
          amount_paisa: number | null
          audience: Database["public"]["Enums"]["coupon_audience"]
          branch_ids: string[]
          code: string
          created_at: string
          created_by: string | null
          ends_on: string | null
          expired_max_days: number | null
          expired_min_days: number | null
          id: string
          is_active: boolean
          kind: Database["public"]["Enums"]["coupon_kind"]
          max_discount_paisa: number | null
          max_uses: number | null
          max_uses_per_member: number | null
          min_duration_days: number | null
          min_price_paisa: number | null
          name: string
          org_id: string
          percent: number | null
          plan_ids: string[]
          starts_on: string
          updated_at: string
        }
        Insert: {
          amount_paisa?: number | null
          audience?: Database["public"]["Enums"]["coupon_audience"]
          branch_ids?: string[]
          code: string
          created_at?: string
          created_by?: string | null
          ends_on?: string | null
          expired_max_days?: number | null
          expired_min_days?: number | null
          id?: string
          is_active?: boolean
          kind: Database["public"]["Enums"]["coupon_kind"]
          max_discount_paisa?: number | null
          max_uses?: number | null
          max_uses_per_member?: number | null
          min_duration_days?: number | null
          min_price_paisa?: number | null
          name: string
          org_id: string
          percent?: number | null
          plan_ids?: string[]
          starts_on?: string
          updated_at?: string
        }
        Update: {
          amount_paisa?: number | null
          audience?: Database["public"]["Enums"]["coupon_audience"]
          branch_ids?: string[]
          code?: string
          created_at?: string
          created_by?: string | null
          ends_on?: string | null
          expired_max_days?: number | null
          expired_min_days?: number | null
          id?: string
          is_active?: boolean
          kind?: Database["public"]["Enums"]["coupon_kind"]
          max_discount_paisa?: number | null
          max_uses?: number | null
          max_uses_per_member?: number | null
          min_duration_days?: number | null
          min_price_paisa?: number | null
          name?: string
          org_id?: string
          percent?: number | null
          plan_ids?: string[]
          starts_on?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "coupons_created_by_fkey"
            columns: ["created_by", "org_id"]
            isOneToOne: false
            referencedRelation: "staff"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "coupons_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "orgs"
            referencedColumns: ["id"]
          },
        ]
      }
      device_commands: {
        Row: {
          args: Json
          command: Database["public"]["Enums"]["device_command_kind"]
          created_at: string
          created_by: string | null
          device_id: string
          done_at: string | null
          id: string
          org_id: string
          picked_at: string | null
          result: string | null
          status: Database["public"]["Enums"]["device_command_status"]
        }
        Insert: {
          args?: Json
          command: Database["public"]["Enums"]["device_command_kind"]
          created_at?: string
          created_by?: string | null
          device_id: string
          done_at?: string | null
          id?: string
          org_id: string
          picked_at?: string | null
          result?: string | null
          status?: Database["public"]["Enums"]["device_command_status"]
        }
        Update: {
          args?: Json
          command?: Database["public"]["Enums"]["device_command_kind"]
          created_at?: string
          created_by?: string | null
          device_id?: string
          done_at?: string | null
          id?: string
          org_id?: string
          picked_at?: string | null
          result?: string | null
          status?: Database["public"]["Enums"]["device_command_status"]
        }
        Relationships: [
          {
            foreignKeyName: "device_commands_created_by_fkey"
            columns: ["created_by", "org_id"]
            isOneToOne: false
            referencedRelation: "staff"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "device_commands_device_fkey"
            columns: ["device_id", "org_id"]
            isOneToOne: false
            referencedRelation: "devices"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "device_commands_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "orgs"
            referencedColumns: ["id"]
          },
        ]
      }
      device_qr_secrets: {
        Row: {
          created_at: string
          device_id: string
          org_id: string
          qr_secret: string
          rotated_at: string | null
        }
        Insert: {
          created_at?: string
          device_id: string
          org_id: string
          qr_secret: string
          rotated_at?: string | null
        }
        Update: {
          created_at?: string
          device_id?: string
          org_id?: string
          qr_secret?: string
          rotated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "device_qr_secrets_device_id_fkey"
            columns: ["device_id"]
            isOneToOne: true
            referencedRelation: "devices"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "device_qr_secrets_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "orgs"
            referencedColumns: ["id"]
          },
        ]
      }
      device_tokens: {
        Row: {
          app_version: string | null
          created_at: string
          id: string
          last_seen_at: string
          member_id: string | null
          org_id: string
          platform: Database["public"]["Enums"]["device_platform"]
          revoked_at: string | null
          staff_id: string | null
          token: string
          updated_at: string
        }
        Insert: {
          app_version?: string | null
          created_at?: string
          id?: string
          last_seen_at?: string
          member_id?: string | null
          org_id: string
          platform: Database["public"]["Enums"]["device_platform"]
          revoked_at?: string | null
          staff_id?: string | null
          token: string
          updated_at?: string
        }
        Update: {
          app_version?: string | null
          created_at?: string
          id?: string
          last_seen_at?: string
          member_id?: string | null
          org_id?: string
          platform?: Database["public"]["Enums"]["device_platform"]
          revoked_at?: string | null
          staff_id?: string | null
          token?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "device_tokens_member_id_fkey"
            columns: ["member_id"]
            isOneToOne: false
            referencedRelation: "member_overview"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "device_tokens_member_id_fkey"
            columns: ["member_id"]
            isOneToOne: false
            referencedRelation: "members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "device_tokens_member_id_org_id_fkey"
            columns: ["member_id", "org_id"]
            isOneToOne: false
            referencedRelation: "member_overview"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "device_tokens_member_id_org_id_fkey"
            columns: ["member_id", "org_id"]
            isOneToOne: false
            referencedRelation: "members"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "device_tokens_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "orgs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "device_tokens_staff_id_fkey"
            columns: ["staff_id"]
            isOneToOne: false
            referencedRelation: "staff"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "device_tokens_staff_id_org_id_fkey"
            columns: ["staff_id", "org_id"]
            isOneToOne: false
            referencedRelation: "staff"
            referencedColumns: ["id", "org_id"]
          },
        ]
      }
      device_unlock_requests: {
        Row: {
          attendance_id: string | null
          consumed_at: string | null
          created_at: string
          device_id: string
          display: Json
          id: string
          member_id: string
          org_id: string
        }
        Insert: {
          attendance_id?: string | null
          consumed_at?: string | null
          created_at?: string
          device_id: string
          display: Json
          id?: string
          member_id: string
          org_id: string
        }
        Update: {
          attendance_id?: string | null
          consumed_at?: string | null
          created_at?: string
          device_id?: string
          display?: Json
          id?: string
          member_id?: string
          org_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "device_unlock_requests_attendance_fkey"
            columns: ["attendance_id", "org_id"]
            isOneToOne: false
            referencedRelation: "attendance"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "device_unlock_requests_attendance_fkey"
            columns: ["attendance_id", "org_id"]
            isOneToOne: false
            referencedRelation: "attendance_detail"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "device_unlock_requests_device_id_fkey"
            columns: ["device_id"]
            isOneToOne: false
            referencedRelation: "devices"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "device_unlock_requests_member_fkey"
            columns: ["member_id", "org_id"]
            isOneToOne: false
            referencedRelation: "member_overview"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "device_unlock_requests_member_fkey"
            columns: ["member_id", "org_id"]
            isOneToOne: false
            referencedRelation: "members"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "device_unlock_requests_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "orgs"
            referencedColumns: ["id"]
          },
        ]
      }
      devices: {
        Row: {
          branch_id: string
          created_at: string
          created_by: string | null
          id: string
          key_hash: string
          key_owner_only: boolean
          key_prefix: string
          key_replaced_at: string | null
          lan_ip: string | null
          last_seen_at: string | null
          name: string
          old_key_seen_at: string | null
          org_id: string
          pending_for: string | null
          pending_key_hash: string | null
          pending_key_prefix: string | null
          pending_owner_only: boolean | null
          pending_since: string | null
          previous_key_hash: string | null
          qr_id: number
          sms_modem: boolean
          status: Database["public"]["Enums"]["device_status"]
          updated_at: string
        }
        Insert: {
          branch_id: string
          created_at?: string
          created_by?: string | null
          id?: string
          key_hash: string
          key_owner_only?: boolean
          key_prefix: string
          key_replaced_at?: string | null
          lan_ip?: string | null
          last_seen_at?: string | null
          name: string
          old_key_seen_at?: string | null
          org_id: string
          pending_for?: string | null
          pending_key_hash?: string | null
          pending_key_prefix?: string | null
          pending_owner_only?: boolean | null
          pending_since?: string | null
          previous_key_hash?: string | null
          qr_id: number
          sms_modem?: boolean
          status?: Database["public"]["Enums"]["device_status"]
          updated_at?: string
        }
        Update: {
          branch_id?: string
          created_at?: string
          created_by?: string | null
          id?: string
          key_hash?: string
          key_owner_only?: boolean
          key_prefix?: string
          key_replaced_at?: string | null
          lan_ip?: string | null
          last_seen_at?: string | null
          name?: string
          old_key_seen_at?: string | null
          org_id?: string
          pending_for?: string | null
          pending_key_hash?: string | null
          pending_key_prefix?: string | null
          pending_owner_only?: boolean | null
          pending_since?: string | null
          previous_key_hash?: string | null
          qr_id?: number
          sms_modem?: boolean
          status?: Database["public"]["Enums"]["device_status"]
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "devices_branch_fkey"
            columns: ["branch_id", "org_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "devices_created_by_fkey"
            columns: ["created_by", "org_id"]
            isOneToOne: false
            referencedRelation: "staff"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "devices_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "orgs"
            referencedColumns: ["id"]
          },
        ]
      }
      door_qr_failures: {
        Row: {
          failed_at: string
          id: number
          member_id: string
          org_id: string
        }
        Insert: {
          failed_at?: string
          id?: never
          member_id: string
          org_id: string
        }
        Update: {
          failed_at?: string
          id?: never
          member_id?: string
          org_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "door_qr_failures_member_fkey"
            columns: ["member_id", "org_id"]
            isOneToOne: false
            referencedRelation: "member_overview"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "door_qr_failures_member_fkey"
            columns: ["member_id", "org_id"]
            isOneToOne: false
            referencedRelation: "members"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "door_qr_failures_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "orgs"
            referencedColumns: ["id"]
          },
        ]
      }
      fees: {
        Row: {
          all_plans: boolean
          amount_paisa: number
          charge_rule: Database["public"]["Enums"]["fee_charge_rule"]
          created_at: string
          id: string
          is_active: boolean
          name: string
          org_id: string
          plan_ids: string[]
          sort_order: number
          updated_at: string
        }
        Insert: {
          all_plans?: boolean
          amount_paisa: number
          charge_rule?: Database["public"]["Enums"]["fee_charge_rule"]
          created_at?: string
          id?: string
          is_active?: boolean
          name: string
          org_id: string
          plan_ids?: string[]
          sort_order?: number
          updated_at?: string
        }
        Update: {
          all_plans?: boolean
          amount_paisa?: number
          charge_rule?: Database["public"]["Enums"]["fee_charge_rule"]
          created_at?: string
          id?: string
          is_active?: boolean
          name?: string
          org_id?: string
          plan_ids?: string[]
          sort_order?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "fees_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "orgs"
            referencedColumns: ["id"]
          },
        ]
      }
      invoices: {
        Row: {
          branch_id: string
          created_at: string
          discount_note: string | null
          discount_paisa: number
          discount_reason: Database["public"]["Enums"]["discount_reason"] | null
          due_paisa: number | null
          id: string
          invoice_no: string
          issued_on: string
          member_id: string
          membership_id: string | null
          notes: string | null
          org_id: string
          paid_paisa: number
          status: Database["public"]["Enums"]["invoice_status"]
          subtotal_paisa: number
          total_paisa: number
          updated_at: string
        }
        Insert: {
          branch_id: string
          created_at?: string
          discount_note?: string | null
          discount_paisa?: number
          discount_reason?:
            | Database["public"]["Enums"]["discount_reason"]
            | null
          due_paisa?: number | null
          id?: string
          invoice_no?: string
          issued_on?: string
          member_id: string
          membership_id?: string | null
          notes?: string | null
          org_id: string
          paid_paisa?: number
          status?: Database["public"]["Enums"]["invoice_status"]
          subtotal_paisa: number
          total_paisa: number
          updated_at?: string
        }
        Update: {
          branch_id?: string
          created_at?: string
          discount_note?: string | null
          discount_paisa?: number
          discount_reason?:
            | Database["public"]["Enums"]["discount_reason"]
            | null
          due_paisa?: number | null
          id?: string
          invoice_no?: string
          issued_on?: string
          member_id?: string
          membership_id?: string | null
          notes?: string | null
          org_id?: string
          paid_paisa?: number
          status?: Database["public"]["Enums"]["invoice_status"]
          subtotal_paisa?: number
          total_paisa?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "invoices_branch_fkey"
            columns: ["branch_id", "org_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "invoices_member_fkey"
            columns: ["member_id", "org_id"]
            isOneToOne: false
            referencedRelation: "member_overview"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "invoices_member_fkey"
            columns: ["member_id", "org_id"]
            isOneToOne: false
            referencedRelation: "members"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "invoices_membership_fkey"
            columns: ["membership_id", "org_id"]
            isOneToOne: false
            referencedRelation: "memberships"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "invoices_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "orgs"
            referencedColumns: ["id"]
          },
        ]
      }
      member_cards: {
        Row: {
          assigned_at: string
          assigned_by: string | null
          card_uid: string
          created_at: string
          id: string
          member_id: string
          org_id: string
          revoke_reason: string | null
          revoked_at: string | null
          revoked_by: string | null
          updated_at: string
        }
        Insert: {
          assigned_at?: string
          assigned_by?: string | null
          card_uid: string
          created_at?: string
          id?: string
          member_id: string
          org_id: string
          revoke_reason?: string | null
          revoked_at?: string | null
          revoked_by?: string | null
          updated_at?: string
        }
        Update: {
          assigned_at?: string
          assigned_by?: string | null
          card_uid?: string
          created_at?: string
          id?: string
          member_id?: string
          org_id?: string
          revoke_reason?: string | null
          revoked_at?: string | null
          revoked_by?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "member_cards_assigned_by_fkey"
            columns: ["assigned_by", "org_id"]
            isOneToOne: false
            referencedRelation: "staff"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "member_cards_member_fkey"
            columns: ["member_id", "org_id"]
            isOneToOne: false
            referencedRelation: "member_overview"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "member_cards_member_fkey"
            columns: ["member_id", "org_id"]
            isOneToOne: false
            referencedRelation: "members"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "member_cards_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "orgs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "member_cards_revoked_by_fkey"
            columns: ["revoked_by", "org_id"]
            isOneToOne: false
            referencedRelation: "staff"
            referencedColumns: ["id", "org_id"]
          },
        ]
      }
      member_notes: {
        Row: {
          body: string
          created_at: string
          created_by: string | null
          done_at: string | null
          done_by: string | null
          follow_up_on: string | null
          id: string
          member_id: string
          org_id: string
        }
        Insert: { body: string; follow_up_on?: string | null; member_id: string }
        Update: { done_at?: string | null }
        Relationships: [
          {
            foreignKeyName: "member_notes_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "staff"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "member_notes_member_id_org_id_fkey"
            columns: ["member_id", "org_id"]
            isOneToOne: false
            referencedRelation: "members"
            referencedColumns: ["id", "org_id"]
          },
        ]
      }
      member_pins: {
        Row: {
          failed_attempts: number
          lock_level: number
          locked_until: string | null
          member_id: string
          org_id: string
          pin_hash: string
          set_at: string
          set_by: string | null
        }
        Insert: {
          failed_attempts?: number
          lock_level?: number
          locked_until?: string | null
          member_id: string
          org_id: string
          pin_hash: string
          set_at?: string
          set_by?: string | null
        }
        Update: {
          failed_attempts?: number
          lock_level?: number
          locked_until?: string | null
          member_id?: string
          org_id?: string
          pin_hash?: string
          set_at?: string
          set_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "member_pins_member_fkey"
            columns: ["member_id", "org_id"]
            isOneToOne: false
            referencedRelation: "member_overview"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "member_pins_member_fkey"
            columns: ["member_id", "org_id"]
            isOneToOne: false
            referencedRelation: "members"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "member_pins_set_by_fkey"
            columns: ["set_by", "org_id"]
            isOneToOne: false
            referencedRelation: "staff"
            referencedColumns: ["id", "org_id"]
          },
        ]
      }
      members: {
        Row: {
          accepted_at: string | null
          app_first_login_at: string | null
          app_invited_at: string | null
          app_invited_via: string | null
          app_last_login_at: string | null
          address: string | null
          archived_at: string | null
          archived_by: string | null
          archived_reason: string | null
          auth_user_id: string | null
          blood_group: string | null
          created_at: string
          created_by: string | null
          date_of_birth: string | null
          email: string | null
          emergency_contact_name: string | null
          emergency_contact_phone: string | null
          full_name: string
          gender: Database["public"]["Enums"]["member_gender"] | null
          home_branch_id: string
          id: string
          invited_at: string | null
          invited_by: string | null
          joined_on: string
          left_on: string | null
          left_reason: string | null
          member_code: string
          notes: string | null
          notifications_opt_out: boolean
          org_id: string
          phone: string
          photo_path: string | null
          profession: string | null
          status: Database["public"]["Enums"]["member_status"]
          updated_at: string
        }
        Insert: {
          accepted_at?: string | null
          app_first_login_at?: string | null
          app_invited_at?: string | null
          app_invited_via?: string | null
          app_last_login_at?: string | null
          address?: string | null
          archived_at?: string | null
          archived_by?: string | null
          archived_reason?: string | null
          auth_user_id?: string | null
          blood_group?: string | null
          created_at?: string
          created_by?: string | null
          date_of_birth?: string | null
          email?: string | null
          emergency_contact_name?: string | null
          emergency_contact_phone?: string | null
          full_name: string
          gender?: Database["public"]["Enums"]["member_gender"] | null
          home_branch_id: string
          id?: string
          invited_at?: string | null
          invited_by?: string | null
          joined_on?: string
          left_on?: string | null
          left_reason?: string | null
          member_code?: string
          notes?: string | null
          notifications_opt_out?: boolean
          org_id: string
          phone: string
          photo_path?: string | null
          profession?: string | null
          status?: Database["public"]["Enums"]["member_status"]
          updated_at?: string
        }
        Update: {
          accepted_at?: string | null
          app_first_login_at?: string | null
          app_invited_at?: string | null
          app_invited_via?: string | null
          app_last_login_at?: string | null
          address?: string | null
          archived_at?: string | null
          archived_by?: string | null
          archived_reason?: string | null
          auth_user_id?: string | null
          blood_group?: string | null
          created_at?: string
          created_by?: string | null
          date_of_birth?: string | null
          email?: string | null
          emergency_contact_name?: string | null
          emergency_contact_phone?: string | null
          full_name?: string
          gender?: Database["public"]["Enums"]["member_gender"] | null
          home_branch_id?: string
          id?: string
          invited_at?: string | null
          invited_by?: string | null
          joined_on?: string
          left_on?: string | null
          left_reason?: string | null
          member_code?: string
          notes?: string | null
          notifications_opt_out?: boolean
          org_id?: string
          phone?: string
          photo_path?: string | null
          profession?: string | null
          status?: Database["public"]["Enums"]["member_status"]
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "members_archived_by_fkey"
            columns: ["archived_by", "org_id"]
            isOneToOne: false
            referencedRelation: "staff"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "members_created_by_fkey"
            columns: ["created_by", "org_id"]
            isOneToOne: false
            referencedRelation: "staff"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "members_home_branch_fkey"
            columns: ["home_branch_id", "org_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "members_invited_by_fkey"
            columns: ["invited_by", "org_id"]
            isOneToOne: false
            referencedRelation: "staff"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "members_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "orgs"
            referencedColumns: ["id"]
          },
        ]
      }
      membership_fees: {
        Row: {
          charge_rule: Database["public"]["Enums"]["fee_charge_rule"]
          charged_paisa: number
          created_at: string
          fee_id: string | null
          id: string
          membership_id: string
          name: string
          org_id: string
          sort_order: number
          waived_paisa: number
        }
        Insert: {
          charge_rule: Database["public"]["Enums"]["fee_charge_rule"]
          charged_paisa?: number
          created_at?: string
          fee_id?: string | null
          id?: string
          membership_id: string
          name: string
          org_id: string
          sort_order?: number
          waived_paisa?: number
        }
        Update: {
          charge_rule?: Database["public"]["Enums"]["fee_charge_rule"]
          charged_paisa?: number
          created_at?: string
          fee_id?: string | null
          id?: string
          membership_id?: string
          name?: string
          org_id?: string
          sort_order?: number
          waived_paisa?: number
        }
        Relationships: [
          {
            foreignKeyName: "membership_fees_fee_fkey"
            columns: ["fee_id", "org_id"]
            isOneToOne: false
            referencedRelation: "fees"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "membership_fees_membership_fkey"
            columns: ["membership_id", "org_id"]
            isOneToOne: false
            referencedRelation: "memberships"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "membership_fees_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "orgs"
            referencedColumns: ["id"]
          },
        ]
      }
      membership_freezes: {
        Row: {
          created_at: string
          created_by: string | null
          days: number | null
          ended_by: string | null
          frozen_on: string
          id: string
          member_id: string
          membership_id: string
          notes: string | null
          org_id: string
          planned_until: string | null
          resumed_on: string | null
        }
        Insert: {
          created_at?: string
          created_by?: string | null
          days?: number | null
          ended_by?: string | null
          frozen_on: string
          id?: string
          member_id: string
          membership_id: string
          notes?: string | null
          org_id: string
          planned_until?: string | null
          resumed_on?: string | null
        }
        Update: {
          created_at?: string
          created_by?: string | null
          days?: number | null
          ended_by?: string | null
          frozen_on?: string
          id?: string
          member_id?: string
          membership_id?: string
          notes?: string | null
          org_id?: string
          planned_until?: string | null
          resumed_on?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "membership_freezes_member_fkey"
            columns: ["member_id"]
            isOneToOne: false
            referencedRelation: "member_overview"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "membership_freezes_member_fkey"
            columns: ["member_id"]
            isOneToOne: false
            referencedRelation: "members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "membership_freezes_membership_fkey"
            columns: ["membership_id", "org_id"]
            isOneToOne: false
            referencedRelation: "memberships"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "membership_freezes_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "orgs"
            referencedColumns: ["id"]
          },
        ]
      }
      membership_plans: {
        Row: {
          branch_ids: string[]
          created_at: string
          description: string | null
          duration_days: number | null
          freeze_days: number
          id: string
          is_active: boolean
          name: string
          org_id: string
          plan_type: Database["public"]["Enums"]["plan_type"]
          price_paisa: number
          session_count: number | null
          signup_fee_paisa: number
          sort_order: number
          updated_at: string
        }
        Insert: {
          branch_ids?: string[]
          created_at?: string
          description?: string | null
          duration_days?: number | null
          freeze_days?: number
          id?: string
          is_active?: boolean
          name: string
          org_id: string
          plan_type: Database["public"]["Enums"]["plan_type"]
          price_paisa: number
          session_count?: number | null
          signup_fee_paisa?: number
          sort_order?: number
          updated_at?: string
        }
        Update: {
          branch_ids?: string[]
          created_at?: string
          description?: string | null
          duration_days?: number | null
          freeze_days?: number
          id?: string
          is_active?: boolean
          name?: string
          org_id?: string
          plan_type?: Database["public"]["Enums"]["plan_type"]
          price_paisa?: number
          session_count?: number | null
          signup_fee_paisa?: number
          sort_order?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "membership_plans_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "orgs"
            referencedColumns: ["id"]
          },
        ]
      }
      memberships: {
        Row: {
          branch_id: string
          cancel_reason: string | null
          cancelled_at: string | null
          created_at: string
          discount_note: string | null
          discount_paisa: number
          discount_reason: Database["public"]["Enums"]["discount_reason"] | null
          end_date: string | null
          frozen_days: number
          freeze_days: number
          frozen_on: string | null
          frozen_until: string | null
          id: string
          member_id: string
          notes: string | null
          org_id: string
          plan_id: string
          plan_name: string
          plan_type: Database["public"]["Enums"]["plan_type"]
          previous_membership_id: string | null
          price_paisa: number
          sessions_remaining: number | null
          sessions_total: number | null
          signup_fee_paisa: number
          signup_fee_waived_paisa: number
          sold_by: string | null
          start_date: string
          status: Database["public"]["Enums"]["membership_status"]
          updated_at: string
        }
        Insert: {
          branch_id: string
          cancel_reason?: string | null
          cancelled_at?: string | null
          created_at?: string
          discount_note?: string | null
          discount_paisa?: number
          discount_reason?:
            | Database["public"]["Enums"]["discount_reason"]
            | null
          end_date?: string | null
          frozen_days?: number
          freeze_days?: number
          frozen_on?: string | null
          frozen_until?: string | null
          id?: string
          member_id: string
          notes?: string | null
          org_id: string
          plan_id: string
          plan_name: string
          plan_type: Database["public"]["Enums"]["plan_type"]
          previous_membership_id?: string | null
          price_paisa: number
          sessions_remaining?: number | null
          sessions_total?: number | null
          signup_fee_paisa?: number
          signup_fee_waived_paisa?: number
          sold_by?: string | null
          start_date: string
          status?: Database["public"]["Enums"]["membership_status"]
          updated_at?: string
        }
        Update: {
          branch_id?: string
          cancel_reason?: string | null
          cancelled_at?: string | null
          created_at?: string
          discount_note?: string | null
          discount_paisa?: number
          discount_reason?:
            | Database["public"]["Enums"]["discount_reason"]
            | null
          end_date?: string | null
          frozen_days?: number
          freeze_days?: number
          frozen_on?: string | null
          frozen_until?: string | null
          id?: string
          member_id?: string
          notes?: string | null
          org_id?: string
          plan_id?: string
          plan_name?: string
          plan_type?: Database["public"]["Enums"]["plan_type"]
          previous_membership_id?: string | null
          price_paisa?: number
          sessions_remaining?: number | null
          sessions_total?: number | null
          signup_fee_paisa?: number
          signup_fee_waived_paisa?: number
          sold_by?: string | null
          start_date?: string
          status?: Database["public"]["Enums"]["membership_status"]
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "memberships_branch_fkey"
            columns: ["branch_id", "org_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "memberships_member_fkey"
            columns: ["member_id", "org_id"]
            isOneToOne: false
            referencedRelation: "member_overview"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "memberships_member_fkey"
            columns: ["member_id", "org_id"]
            isOneToOne: false
            referencedRelation: "members"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "memberships_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "orgs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "memberships_plan_fkey"
            columns: ["plan_id", "org_id"]
            isOneToOne: false
            referencedRelation: "membership_plans"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "memberships_previous_membership_id_fkey"
            columns: ["previous_membership_id"]
            isOneToOne: false
            referencedRelation: "member_overview"
            referencedColumns: ["current_membership_id"]
          },
          {
            foreignKeyName: "memberships_previous_membership_id_fkey"
            columns: ["previous_membership_id"]
            isOneToOne: false
            referencedRelation: "memberships"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "memberships_sold_by_fkey"
            columns: ["sold_by", "org_id"]
            isOneToOne: false
            referencedRelation: "staff"
            referencedColumns: ["id", "org_id"]
          },
        ]
      }
      notification_messages: {
        Row: {
          announcement_id: string | null
          attempts: number
          body: string
          branch_id: string | null
          channel: Database["public"]["Enums"]["notification_channel"]
          created_at: string
          created_by: string | null
          dedupe_key: string
          delivered_at: string | null
          delivery_status: string | null
          device_id: string | null
          event: Database["public"]["Enums"]["notification_event"]
          id: string
          last_error: string | null
          member_id: string | null
          next_attempt_at: string
          org_id: string
          priority_at: string | null
          provider: Database["public"]["Enums"]["notification_provider"] | null
          provider_message_id: string | null
          provider_status: number | null
          request_id: number | null
          retry_window_started_at: string
          route: string | null
          scheduled_for: string
          sent_at: string | null
          sim_attempts: number
          sim_refs: number[] | null
          sim_refs_done: number[]
          staff_id: string | null
          status: Database["public"]["Enums"]["notification_status"]
          subject: string | null
          to_address: string
          updated_at: string
          visitor_id: string | null
        }
        Insert: {
          announcement_id?: string | null
          attempts?: number
          body: string
          branch_id?: string | null
          channel: Database["public"]["Enums"]["notification_channel"]
          created_at?: string
          created_by?: string | null
          dedupe_key: string
          delivered_at?: string | null
          delivery_status?: string | null
          device_id?: string | null
          event: Database["public"]["Enums"]["notification_event"]
          id?: string
          last_error?: string | null
          member_id?: string | null
          next_attempt_at?: string
          org_id: string
          priority_at?: string | null
          provider?: Database["public"]["Enums"]["notification_provider"] | null
          provider_message_id?: string | null
          provider_status?: number | null
          request_id?: number | null
          retry_window_started_at?: string
          route?: string | null
          scheduled_for?: string
          sent_at?: string | null
          sim_attempts?: number
          sim_refs?: number[] | null
          sim_refs_done?: number[]
          staff_id?: string | null
          status?: Database["public"]["Enums"]["notification_status"]
          subject?: string | null
          to_address: string
          updated_at?: string
          visitor_id?: string | null
        }
        Update: {
          announcement_id?: string | null
          attempts?: number
          body?: string
          branch_id?: string | null
          channel?: Database["public"]["Enums"]["notification_channel"]
          created_at?: string
          created_by?: string | null
          dedupe_key?: string
          delivered_at?: string | null
          delivery_status?: string | null
          device_id?: string | null
          event?: Database["public"]["Enums"]["notification_event"]
          id?: string
          last_error?: string | null
          member_id?: string | null
          next_attempt_at?: string
          org_id?: string
          priority_at?: string | null
          provider?: Database["public"]["Enums"]["notification_provider"] | null
          provider_message_id?: string | null
          provider_status?: number | null
          request_id?: number | null
          retry_window_started_at?: string
          route?: string | null
          scheduled_for?: string
          sent_at?: string | null
          sim_attempts?: number
          sim_refs?: number[] | null
          sim_refs_done?: number[]
          staff_id?: string | null
          status?: Database["public"]["Enums"]["notification_status"]
          subject?: string | null
          to_address?: string
          updated_at?: string
          visitor_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "notification_messages_device_fk"
            columns: ["device_id", "org_id"]
            isOneToOne: false
            referencedRelation: "devices"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "notification_messages_announcement_fk"
            columns: ["announcement_id", "org_id"]
            isOneToOne: false
            referencedRelation: "announcement_overview"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "notification_messages_announcement_fk"
            columns: ["announcement_id", "org_id"]
            isOneToOne: false
            referencedRelation: "announcements"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "notification_messages_branch_fk"
            columns: ["branch_id", "org_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "notification_messages_branch_id_fkey"
            columns: ["branch_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notification_messages_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "staff"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notification_messages_member_fk"
            columns: ["member_id", "org_id"]
            isOneToOne: false
            referencedRelation: "member_overview"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "notification_messages_member_fk"
            columns: ["member_id", "org_id"]
            isOneToOne: false
            referencedRelation: "members"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "notification_messages_member_id_fkey"
            columns: ["member_id"]
            isOneToOne: false
            referencedRelation: "member_overview"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notification_messages_member_id_fkey"
            columns: ["member_id"]
            isOneToOne: false
            referencedRelation: "members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notification_messages_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "orgs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notification_messages_staff_fk"
            columns: ["staff_id", "org_id"]
            isOneToOne: false
            referencedRelation: "staff"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "notification_messages_staff_id_fkey"
            columns: ["staff_id"]
            isOneToOne: false
            referencedRelation: "staff"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notification_messages_visitor_fk"
            columns: ["visitor_id", "org_id"]
            isOneToOne: false
            referencedRelation: "visitors"
            referencedColumns: ["id", "org_id"]
          },
        ]
      }
      notification_providers: {
        Row: {
          balance: Json | null
          balance_checked_at: string | null
          balance_error: string | null
          balance_request_id: number | null
          channel: Database["public"]["Enums"]["notification_channel"]
          config: Json
          created_at: string
          created_by: string | null
          endpoint_url: string | null
          id: string
          is_active: boolean
          org_id: string
          provider: Database["public"]["Enums"]["notification_provider"]
          secret_name: string | null
          sender_id: string | null
          updated_at: string
        }
        Insert: {
          balance?: Json | null
          balance_checked_at?: string | null
          balance_error?: string | null
          balance_request_id?: number | null
          channel: Database["public"]["Enums"]["notification_channel"]
          config?: Json
          created_at?: string
          created_by?: string | null
          endpoint_url?: string | null
          id?: string
          is_active?: boolean
          org_id: string
          provider: Database["public"]["Enums"]["notification_provider"]
          secret_name?: string | null
          sender_id?: string | null
          updated_at?: string
        }
        Update: {
          balance?: Json | null
          balance_checked_at?: string | null
          balance_error?: string | null
          balance_request_id?: number | null
          channel?: Database["public"]["Enums"]["notification_channel"]
          config?: Json
          created_at?: string
          created_by?: string | null
          endpoint_url?: string | null
          id?: string
          is_active?: boolean
          org_id?: string
          provider?: Database["public"]["Enums"]["notification_provider"]
          secret_name?: string | null
          sender_id?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "notification_providers_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "staff"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notification_providers_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "orgs"
            referencedColumns: ["id"]
          },
        ]
      }
      notification_rules: {
        Row: {
          channel: Database["public"]["Enums"]["notification_channel"]
          created_at: string
          enabled: boolean
          event: Database["public"]["Enums"]["notification_event"]
          id: string
          min_amount_paisa: number
          offset_days: number
          org_id: string
          repeat_after_days: number
          send_at_local: string
          updated_at: string
        }
        Insert: {
          channel: Database["public"]["Enums"]["notification_channel"]
          created_at?: string
          enabled?: boolean
          event: Database["public"]["Enums"]["notification_event"]
          id?: string
          min_amount_paisa?: number
          offset_days?: number
          org_id: string
          repeat_after_days?: number
          send_at_local?: string
          updated_at?: string
        }
        Update: {
          channel?: Database["public"]["Enums"]["notification_channel"]
          created_at?: string
          enabled?: boolean
          event?: Database["public"]["Enums"]["notification_event"]
          id?: string
          min_amount_paisa?: number
          offset_days?: number
          org_id?: string
          repeat_after_days?: number
          send_at_local?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "notification_rules_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "orgs"
            referencedColumns: ["id"]
          },
        ]
      }
      notification_templates: {
        Row: {
          body: string
          channel: Database["public"]["Enums"]["notification_channel"]
          created_at: string
          event: Database["public"]["Enums"]["notification_event"]
          id: string
          is_active: boolean
          locale: string
          org_id: string
          subject: string | null
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          body: string
          channel: Database["public"]["Enums"]["notification_channel"]
          created_at?: string
          event: Database["public"]["Enums"]["notification_event"]
          id?: string
          is_active?: boolean
          locale?: string
          org_id: string
          subject?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          body?: string
          channel?: Database["public"]["Enums"]["notification_channel"]
          created_at?: string
          event?: Database["public"]["Enums"]["notification_event"]
          id?: string
          is_active?: boolean
          locale?: string
          org_id?: string
          subject?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "notification_templates_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "orgs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notification_templates_updated_by_fkey"
            columns: ["updated_by"]
            isOneToOne: false
            referencedRelation: "staff"
            referencedColumns: ["id"]
          },
        ]
      }
      org_counters: {
        Row: {
          invoice_seq: number
          member_seq: number
          org_id: string
        }
        Insert: {
          invoice_seq?: number
          member_seq?: number
          org_id: string
        }
        Update: {
          invoice_seq?: number
          member_seq?: number
          org_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "org_counters_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: true
            referencedRelation: "orgs"
            referencedColumns: ["id"]
          },
        ]
      }
      org_holidays: {
        Row: {
          created_at: string
          created_by: string | null
          id: string
          name: string
          on_date: string
          org_id: string
          updated_at: string
        }
        Insert: {
          created_at?: string
          created_by?: string | null
          id?: string
          name: string
          on_date: string
          org_id: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          id?: string
          name?: string
          on_date?: string
          org_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "org_holidays_created_by_fkey"
            columns: ["created_by", "org_id"]
            isOneToOne: false
            referencedRelation: "staff"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "org_holidays_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "orgs"
            referencedColumns: ["id"]
          },
        ]
      }
      orgs: {
        Row: {
          address: string | null
          created_at: string
          currency: string
          email: string | null
          fee_catalogue_enabled: boolean
          id: string
          invoice_terms: string | null
          legal_name: string | null
          logo_path: string | null
          max_branches: number
          name: string
          pan_no: string | null
          phone: string | null
          settings: Json
          slug: string
          standard_signup_fee_paisa: number
          status: Database["public"]["Enums"]["org_status"]
          subscription_tier: string
          tax_note: string | null
          timezone: string
          updated_at: string
        }
        Insert: {
          address?: string | null
          created_at?: string
          currency?: string
          email?: string | null
          fee_catalogue_enabled?: boolean
          id?: string
          invoice_terms?: string | null
          legal_name?: string | null
          logo_path?: string | null
          max_branches?: number
          name: string
          pan_no?: string | null
          phone?: string | null
          settings?: Json
          slug: string
          standard_signup_fee_paisa?: number
          status?: Database["public"]["Enums"]["org_status"]
          subscription_tier?: string
          tax_note?: string | null
          timezone?: string
          updated_at?: string
        }
        Update: {
          address?: string | null
          created_at?: string
          currency?: string
          email?: string | null
          fee_catalogue_enabled?: boolean
          id?: string
          invoice_terms?: string | null
          legal_name?: string | null
          logo_path?: string | null
          max_branches?: number
          name?: string
          pan_no?: string | null
          phone?: string | null
          settings?: Json
          slug?: string
          standard_signup_fee_paisa?: number
          status?: Database["public"]["Enums"]["org_status"]
          subscription_tier?: string
          tax_note?: string | null
          timezone?: string
          updated_at?: string
        }
        Relationships: []
      }
      payments: {
        Row: {
          amount_paisa: number
          branch_id: string
          collected_by: string | null
          created_at: string
          id: string
          invoice_id: string | null
          kind: Database["public"]["Enums"]["payment_kind"]
          member_id: string
          membership_id: string | null
          method: Database["public"]["Enums"]["payment_method"]
          notes: string | null
          org_id: string
          paid_at: string
          reason: string | null
          reference_no: string | null
        }
        Insert: {
          amount_paisa: number
          branch_id: string
          collected_by?: string | null
          created_at?: string
          id?: string
          invoice_id?: string | null
          kind?: Database["public"]["Enums"]["payment_kind"]
          member_id: string
          membership_id?: string | null
          method: Database["public"]["Enums"]["payment_method"]
          notes?: string | null
          org_id: string
          paid_at?: string
          reason?: string | null
          reference_no?: string | null
        }
        Update: {
          amount_paisa?: number
          branch_id?: string
          collected_by?: string | null
          created_at?: string
          id?: string
          invoice_id?: string | null
          kind?: Database["public"]["Enums"]["payment_kind"]
          member_id?: string
          membership_id?: string | null
          method?: Database["public"]["Enums"]["payment_method"]
          notes?: string | null
          org_id?: string
          paid_at?: string
          reason?: string | null
          reference_no?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "payments_branch_fkey"
            columns: ["branch_id", "org_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "payments_collected_by_fkey"
            columns: ["collected_by", "org_id"]
            isOneToOne: false
            referencedRelation: "staff"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "payments_invoice_fkey"
            columns: ["invoice_id", "org_id"]
            isOneToOne: false
            referencedRelation: "invoices"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "payments_member_fkey"
            columns: ["member_id", "org_id"]
            isOneToOne: false
            referencedRelation: "member_overview"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "payments_member_fkey"
            columns: ["member_id", "org_id"]
            isOneToOne: false
            referencedRelation: "members"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "payments_membership_fkey"
            columns: ["membership_id", "org_id"]
            isOneToOne: false
            referencedRelation: "memberships"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "payments_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "orgs"
            referencedColumns: ["id"]
          },
        ]
      }
      pt_sessions: {
        Row: {
          branch_id: string
          cancel_reason: string | null
          cancelled_at: string | null
          completed_at: string | null
          created_at: string
          created_by: string | null
          duration_minutes: number
          id: string
          member_id: string
          membership_id: string | null
          notes: string | null
          org_id: string
          scheduled_at: string
          status: Database["public"]["Enums"]["pt_session_status"]
          trainer_id: string
          updated_at: string
        }
        Insert: {
          branch_id: string
          cancel_reason?: string | null
          cancelled_at?: string | null
          completed_at?: string | null
          created_at?: string
          created_by?: string | null
          duration_minutes?: number
          id?: string
          member_id: string
          membership_id?: string | null
          notes?: string | null
          org_id: string
          scheduled_at: string
          status?: Database["public"]["Enums"]["pt_session_status"]
          trainer_id: string
          updated_at?: string
        }
        Update: {
          branch_id?: string
          cancel_reason?: string | null
          cancelled_at?: string | null
          completed_at?: string | null
          created_at?: string
          created_by?: string | null
          duration_minutes?: number
          id?: string
          member_id?: string
          membership_id?: string | null
          notes?: string | null
          org_id?: string
          scheduled_at?: string
          status?: Database["public"]["Enums"]["pt_session_status"]
          trainer_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "pt_sessions_branch_fkey"
            columns: ["branch_id", "org_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "pt_sessions_member_fkey"
            columns: ["member_id", "org_id"]
            isOneToOne: false
            referencedRelation: "member_overview"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "pt_sessions_member_fkey"
            columns: ["member_id", "org_id"]
            isOneToOne: false
            referencedRelation: "members"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "pt_sessions_membership_fkey"
            columns: ["membership_id", "org_id"]
            isOneToOne: false
            referencedRelation: "memberships"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "pt_sessions_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "orgs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pt_sessions_trainer_fkey"
            columns: ["trainer_id", "org_id"]
            isOneToOne: false
            referencedRelation: "staff"
            referencedColumns: ["id", "org_id"]
          },
        ]
      }
      push_log: {
        Row: {
          created_at: string
          device_token_id: string | null
          error: string | null
          id: string
          member_id: string | null
          org_id: string
          status: string
          title: string
        }
        Insert: {
          created_at?: string
          device_token_id?: string | null
          error?: string | null
          id?: string
          member_id?: string | null
          org_id: string
          status: string
          title: string
        }
        Update: {
          created_at?: string
          device_token_id?: string | null
          error?: string | null
          id?: string
          member_id?: string | null
          org_id?: string
          status?: string
          title?: string
        }
        Relationships: [
          {
            foreignKeyName: "push_log_device_token_id_fkey"
            columns: ["device_token_id"]
            isOneToOne: false
            referencedRelation: "device_tokens"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "push_log_member_id_fkey"
            columns: ["member_id"]
            isOneToOne: false
            referencedRelation: "member_overview"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "push_log_member_id_fkey"
            columns: ["member_id"]
            isOneToOne: false
            referencedRelation: "members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "push_log_member_id_org_id_fkey"
            columns: ["member_id", "org_id"]
            isOneToOne: false
            referencedRelation: "member_overview"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "push_log_member_id_org_id_fkey"
            columns: ["member_id", "org_id"]
            isOneToOne: false
            referencedRelation: "members"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "push_log_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "orgs"
            referencedColumns: ["id"]
          },
        ]
      }
      pin_reset_requests: {
        Row: {
          created_at: string
          delivery: string | null
          handled_at: string | null
          handled_by: string | null
          id: string
          last_requested_at: string
          member_id: string
          org_id: string
          request_count: number
          requested_at: string
          status: Database["public"]["Enums"]["pin_reset_request_status"]
          updated_at: string
        }
        Insert: {
          created_at?: string
          delivery?: string | null
          handled_at?: string | null
          handled_by?: string | null
          id?: string
          last_requested_at?: string
          member_id: string
          org_id: string
          request_count?: number
          requested_at?: string
          status?: Database["public"]["Enums"]["pin_reset_request_status"]
          updated_at?: string
        }
        Update: {
          created_at?: string
          delivery?: string | null
          handled_at?: string | null
          handled_by?: string | null
          id?: string
          last_requested_at?: string
          member_id?: string
          org_id?: string
          request_count?: number
          requested_at?: string
          status?: Database["public"]["Enums"]["pin_reset_request_status"]
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "pin_reset_requests_handled_by_fkey"
            columns: ["handled_by", "org_id"]
            isOneToOne: false
            referencedRelation: "staff"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "pin_reset_requests_member_fkey"
            columns: ["member_id", "org_id"]
            isOneToOne: false
            referencedRelation: "member_overview"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "pin_reset_requests_member_fkey"
            columns: ["member_id", "org_id"]
            isOneToOne: false
            referencedRelation: "members"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "pin_reset_requests_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "orgs"
            referencedColumns: ["id"]
          },
        ]
      }
      renewal_requests: {
        Row: {
          card_stock_id: string | null
          created_at: string
          handled_at: string | null
          handled_by: string | null
          handled_note: string | null
          id: string
          last_requested_at: string
          member_id: string
          note: string | null
          org_id: string
          phone: string | null
          request_count: number
          requested_at: string
          status: Database["public"]["Enums"]["renewal_request_status"]
          updated_at: string
        }
        Insert: {
          card_stock_id?: string | null
          created_at?: string
          handled_at?: string | null
          handled_by?: string | null
          handled_note?: string | null
          id?: string
          last_requested_at?: string
          member_id: string
          note?: string | null
          org_id: string
          phone?: string | null
          request_count?: number
          requested_at?: string
          status?: Database["public"]["Enums"]["renewal_request_status"]
          updated_at?: string
        }
        Update: {
          card_stock_id?: string | null
          created_at?: string
          handled_at?: string | null
          handled_by?: string | null
          handled_note?: string | null
          id?: string
          last_requested_at?: string
          member_id?: string
          note?: string | null
          org_id?: string
          phone?: string | null
          request_count?: number
          requested_at?: string
          status?: Database["public"]["Enums"]["renewal_request_status"]
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "renewal_requests_card_stock_fkey"
            columns: ["card_stock_id", "org_id"]
            isOneToOne: false
            referencedRelation: "card_stock"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "renewal_requests_card_stock_fkey"
            columns: ["card_stock_id", "org_id"]
            isOneToOne: false
            referencedRelation: "card_stock_overview"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "renewal_requests_handled_by_fkey"
            columns: ["handled_by", "org_id"]
            isOneToOne: false
            referencedRelation: "staff"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "renewal_requests_member_fkey"
            columns: ["member_id", "org_id"]
            isOneToOne: false
            referencedRelation: "member_overview"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "renewal_requests_member_fkey"
            columns: ["member_id", "org_id"]
            isOneToOne: false
            referencedRelation: "members"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "renewal_requests_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "orgs"
            referencedColumns: ["id"]
          },
        ]
      }
      sim_calls: {
        Row: {
          created_at: string
          device_id: string | null
          ended_at: string | null
          forward_to: string | null
          from_msisdn: string | null
          id: string
          member_id: string | null
          org_id: string
          rings: number
          seen_at: string | null
          seen_by: string | null
          started_at: string
          visitor_id: string | null
        }
        Insert: {
          created_at?: string
          device_id?: string | null
          ended_at?: string | null
          forward_to?: string | null
          from_msisdn?: string | null
          id?: string
          member_id?: string | null
          org_id: string
          rings?: number
          seen_at?: string | null
          seen_by?: string | null
          started_at: string
          visitor_id?: string | null
        }
        Update: {
          created_at?: string
          device_id?: string | null
          ended_at?: string | null
          forward_to?: string | null
          from_msisdn?: string | null
          id?: string
          member_id?: string | null
          org_id?: string
          rings?: number
          seen_at?: string | null
          seen_by?: string | null
          started_at?: string
          visitor_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "sim_calls_device_fk"
            columns: ["device_id", "org_id"]
            isOneToOne: false
            referencedRelation: "devices"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "sim_calls_member_fk"
            columns: ["member_id", "org_id"]
            isOneToOne: false
            referencedRelation: "member_overview"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "sim_calls_member_fk"
            columns: ["member_id", "org_id"]
            isOneToOne: false
            referencedRelation: "members"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "sim_calls_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "orgs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sim_calls_seen_by_fkey"
            columns: ["seen_by"]
            isOneToOne: false
            referencedRelation: "staff"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sim_calls_visitor_fk"
            columns: ["visitor_id", "org_id"]
            isOneToOne: false
            referencedRelation: "visitors"
            referencedColumns: ["id", "org_id"]
          },
        ]
      }
      sms_inbound: {
        Row: {
          body: string
          created_at: string
          device_id: string | null
          from_msisdn: string
          id: string
          keyword: string | null
          member_id: string | null
          org_id: string
          parts: number
          read_at: string | null
          read_by: string | null
          received_at: string
          visitor_id: string | null
        }
        Insert: {
          body: string
          created_at?: string
          device_id?: string | null
          from_msisdn: string
          id?: string
          keyword?: string | null
          member_id?: string | null
          org_id: string
          parts?: number
          read_at?: string | null
          read_by?: string | null
          received_at?: string
          visitor_id?: string | null
        }
        Update: {
          body?: string
          created_at?: string
          device_id?: string | null
          from_msisdn?: string
          id?: string
          keyword?: string | null
          member_id?: string | null
          org_id?: string
          parts?: number
          read_at?: string | null
          read_by?: string | null
          received_at?: string
          visitor_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "sms_inbound_device_fk"
            columns: ["device_id", "org_id"]
            isOneToOne: false
            referencedRelation: "devices"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "sms_inbound_member_fk"
            columns: ["member_id", "org_id"]
            isOneToOne: false
            referencedRelation: "member_overview"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "sms_inbound_member_fk"
            columns: ["member_id", "org_id"]
            isOneToOne: false
            referencedRelation: "members"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "sms_inbound_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "orgs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sms_inbound_read_by_fkey"
            columns: ["read_by"]
            isOneToOne: false
            referencedRelation: "staff"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sms_inbound_visitor_fk"
            columns: ["visitor_id", "org_id"]
            isOneToOne: false
            referencedRelation: "visitors"
            referencedColumns: ["id", "org_id"]
          },
        ]
      }
      sms_modems: {
        Row: {
          balance_at: string | null
          balance_text: string | null
          balance_ussd: string | null
          created_at: string
          csq: number | null
          daily_limit: number
          delivery_reports: boolean
          device_id: string
          enabled: boolean
          fallback_after_min: number
          forward_after_sec: number
          forward_checked_at: string | null
          forward_number: string | null
          forward_state: string
          fw: string | null
          last_error: string | null
          last_seen_at: string | null
          max_sim_attempts: number
          network_pause_min: number
          operator: string | null
          org_id: string
          paused: boolean
          reg_state: string | null
          send_gap_sec: number
          sent_day: string | null
          sent_today: number
          sim_state: string | null
          smsc: string | null
          smsc_checked_at: string | null
          updated_at: string
        }
        Insert: {
          balance_at?: string | null
          balance_text?: string | null
          balance_ussd?: string | null
          created_at?: string
          csq?: number | null
          daily_limit?: number
          delivery_reports?: boolean
          device_id: string
          enabled?: boolean
          fallback_after_min?: number
          forward_after_sec?: number
          forward_checked_at?: string | null
          forward_number?: string | null
          forward_state?: string
          fw?: string | null
          last_error?: string | null
          last_seen_at?: string | null
          max_sim_attempts?: number
          network_pause_min?: number
          operator?: string | null
          org_id: string
          paused?: boolean
          reg_state?: string | null
          send_gap_sec?: number
          sent_day?: string | null
          sent_today?: number
          sim_state?: string | null
          smsc?: string | null
          smsc_checked_at?: string | null
          updated_at?: string
        }
        Update: {
          balance_at?: string | null
          balance_text?: string | null
          balance_ussd?: string | null
          created_at?: string
          csq?: number | null
          daily_limit?: number
          delivery_reports?: boolean
          device_id?: string
          enabled?: boolean
          fallback_after_min?: number
          forward_after_sec?: number
          forward_checked_at?: string | null
          forward_number?: string | null
          forward_state?: string
          fw?: string | null
          last_error?: string | null
          last_seen_at?: string | null
          max_sim_attempts?: number
          network_pause_min?: number
          operator?: string | null
          org_id?: string
          paused?: boolean
          reg_state?: string | null
          send_gap_sec?: number
          sent_day?: string | null
          sent_today?: number
          sim_state?: string | null
          smsc?: string | null
          smsc_checked_at?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "sms_modems_device_fkey"
            columns: ["device_id", "org_id"]
            isOneToOne: true
            referencedRelation: "devices"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "sms_modems_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "orgs"
            referencedColumns: ["id"]
          },
        ]
      }
      sms_opt_outs: {
        Row: {
          created_at: string
          msisdn: string
          org_id: string
          source: string
        }
        Insert: {
          created_at?: string
          msisdn: string
          org_id: string
          source: string
        }
        Update: {
          created_at?: string
          msisdn?: string
          org_id?: string
          source?: string
        }
        Relationships: [
          {
            foreignKeyName: "sms_opt_outs_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "orgs"
            referencedColumns: ["id"]
          },
        ]
      }
      permissions: {
        Row: {
          allowed_roles: Database["public"]["Enums"]["staff_role"][]
          description: string | null
          grp: string
          key: string
          label: string
          sort: number
        }
        Insert: {
          allowed_roles: Database["public"]["Enums"]["staff_role"][]
          description?: string | null
          grp: string
          key: string
          label: string
          sort?: number
        }
        Update: {
          allowed_roles?: Database["public"]["Enums"]["staff_role"][]
          description?: string | null
          grp?: string
          key?: string
          label?: string
          sort?: number
        }
        Relationships: []
      }
      staff_role_permissions: {
        Row: {
          permission_key: string
          role_id: string
        }
        Insert: {
          permission_key: string
          role_id: string
        }
        Update: {
          permission_key?: string
          role_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "staff_role_permissions_permission_key_fkey"
            columns: ["permission_key"]
            isOneToOne: false
            referencedRelation: "permissions"
            referencedColumns: ["key"]
          },
          {
            foreignKeyName: "staff_role_permissions_role_id_fkey"
            columns: ["role_id"]
            isOneToOne: false
            referencedRelation: "staff_roles"
            referencedColumns: ["id"]
          },
        ]
      }
      staff_roles: {
        Row: {
          base_role: Database["public"]["Enums"]["staff_role"]
          color: string
          created_at: string
          description: string | null
          id: string
          is_system: boolean
          name: string
          org_id: string
          updated_at: string
        }
        Insert: {
          base_role: Database["public"]["Enums"]["staff_role"]
          color?: string
          created_at?: string
          description?: string | null
          id?: string
          is_system?: boolean
          name: string
          org_id: string
          updated_at?: string
        }
        Update: {
          base_role?: Database["public"]["Enums"]["staff_role"]
          color?: string
          created_at?: string
          description?: string | null
          id?: string
          is_system?: boolean
          name?: string
          org_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "staff_roles_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "orgs"
            referencedColumns: ["id"]
          },
        ]
      }
      staff: {
        Row: {
          accepted_at: string | null
          account_link: string | null
          auth_user_id: string | null
          branch_ids: string[]
          created_at: string
          deleted_at: string | null
          deleted_by: string | null
          email: string
          email_attached_at: string
          full_name: string
          id: string
          invited_at: string
          invited_by: string | null
          org_id: string
          phone: string | null
          role: Database["public"]["Enums"]["staff_role"]
          role_id: string | null
          status: Database["public"]["Enums"]["staff_status"]
          updated_at: string
        }
        Insert: {
          accepted_at?: string | null
          account_link?: string | null
          auth_user_id?: string | null
          branch_ids?: string[]
          created_at?: string
          deleted_at?: string | null
          deleted_by?: string | null
          email: string
          email_attached_at?: string
          full_name: string
          id?: string
          invited_at?: string
          invited_by?: string | null
          org_id: string
          phone?: string | null
          role: Database["public"]["Enums"]["staff_role"]
          role_id?: string | null
          status?: Database["public"]["Enums"]["staff_status"]
          updated_at?: string
        }
        Update: {
          accepted_at?: string | null
          account_link?: string | null
          auth_user_id?: string | null
          branch_ids?: string[]
          created_at?: string
          deleted_at?: string | null
          deleted_by?: string | null
          email?: string
          email_attached_at?: string
          full_name?: string
          id?: string
          invited_at?: string
          invited_by?: string | null
          org_id?: string
          phone?: string | null
          role?: Database["public"]["Enums"]["staff_role"]
          role_id?: string | null
          status?: Database["public"]["Enums"]["staff_status"]
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "staff_role_id_fkey"
            columns: ["role_id"]
            isOneToOne: false
            referencedRelation: "staff_roles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "staff_invited_by_fkey"
            columns: ["invited_by"]
            isOneToOne: false
            referencedRelation: "staff"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "staff_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "orgs"
            referencedColumns: ["id"]
          },
        ]
      }
      staff_attendance: {
        Row: {
          attended_on: string
          auto_closed: boolean
          branch_id: string
          clocked_in_at: string
          clocked_out_at: string | null
          created_at: string
          device_id: string | null
          id: string
          in_source: string
          notes: string | null
          org_id: string
          out_source: string | null
          staff_id: string
        }
        Insert: {
          attended_on: string
          auto_closed?: boolean
          branch_id: string
          clocked_in_at?: string
          clocked_out_at?: string | null
          created_at?: string
          device_id?: string | null
          id?: string
          in_source?: string
          notes?: string | null
          org_id: string
          out_source?: string | null
          staff_id: string
        }
        Update: {
          attended_on?: string
          auto_closed?: boolean
          branch_id?: string
          clocked_in_at?: string
          clocked_out_at?: string | null
          created_at?: string
          device_id?: string | null
          id?: string
          in_source?: string
          notes?: string | null
          org_id?: string
          out_source?: string | null
          staff_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "staff_attendance_branch_fkey"
            columns: ["branch_id", "org_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "staff_attendance_device_fkey"
            columns: ["device_id", "org_id"]
            isOneToOne: false
            referencedRelation: "devices"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "staff_attendance_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "orgs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "staff_attendance_staff_fkey"
            columns: ["staff_id", "org_id"]
            isOneToOne: false
            referencedRelation: "staff"
            referencedColumns: ["id", "org_id"]
          },
        ]
      }
      staff_cards: {
        Row: {
          assigned_at: string
          assigned_by: string | null
          card_uid: string
          created_at: string
          id: string
          org_id: string
          revoke_reason: string | null
          revoked_at: string | null
          revoked_by: string | null
          staff_id: string
          updated_at: string
        }
        Insert: {
          assigned_at?: string
          assigned_by?: string | null
          card_uid: string
          created_at?: string
          id?: string
          org_id: string
          revoke_reason?: string | null
          revoked_at?: string | null
          revoked_by?: string | null
          staff_id: string
          updated_at?: string
        }
        Update: {
          assigned_at?: string
          assigned_by?: string | null
          card_uid?: string
          created_at?: string
          id?: string
          org_id?: string
          revoke_reason?: string | null
          revoked_at?: string | null
          revoked_by?: string | null
          staff_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "staff_cards_assigned_by_fkey"
            columns: ["assigned_by", "org_id"]
            isOneToOne: false
            referencedRelation: "staff"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "staff_cards_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "orgs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "staff_cards_revoked_by_fkey"
            columns: ["revoked_by", "org_id"]
            isOneToOne: false
            referencedRelation: "staff"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "staff_cards_staff_fkey"
            columns: ["staff_id", "org_id"]
            isOneToOne: false
            referencedRelation: "staff"
            referencedColumns: ["id", "org_id"]
          },
        ]
      }
      unassigned_card_scans: {
        Row: {
          branch_id: string
          card_uid: string
          device_id: string
          first_seen_at: string
          id: string
          last_seen_at: string
          org_id: string
          scan_count: number
        }
        Insert: {
          branch_id: string
          card_uid: string
          device_id: string
          first_seen_at?: string
          id?: string
          last_seen_at?: string
          org_id: string
          scan_count?: number
        }
        Update: {
          branch_id?: string
          card_uid?: string
          device_id?: string
          first_seen_at?: string
          id?: string
          last_seen_at?: string
          org_id?: string
          scan_count?: number
        }
        Relationships: [
          {
            foreignKeyName: "unassigned_card_scans_branch_fkey"
            columns: ["branch_id", "org_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "unassigned_card_scans_device_fkey"
            columns: ["device_id", "org_id"]
            isOneToOne: false
            referencedRelation: "devices"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "unassigned_card_scans_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "orgs"
            referencedColumns: ["id"]
          },
        ]
      }
      visitor_member_dismissals: {
        Row: {
          dismissed_at: string
          dismissed_by: string | null
          member_id: string
          org_id: string
          visitor_id: string
        }
        Insert: {
          dismissed_at?: string
          dismissed_by?: string | null
          member_id: string
          org_id: string
          visitor_id: string
        }
        Update: {
          dismissed_at?: string
          dismissed_by?: string | null
          member_id?: string
          org_id?: string
          visitor_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "visitor_member_dismissals_dismissed_by_fkey"
            columns: ["dismissed_by"]
            isOneToOne: false
            referencedRelation: "staff"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "visitor_member_dismissals_member_id_org_id_fkey"
            columns: ["member_id", "org_id"]
            isOneToOne: false
            referencedRelation: "member_overview"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "visitor_member_dismissals_member_id_org_id_fkey"
            columns: ["member_id", "org_id"]
            isOneToOne: false
            referencedRelation: "members"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "visitor_member_dismissals_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "orgs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "visitor_member_dismissals_visitor_id_org_id_fkey"
            columns: ["visitor_id", "org_id"]
            isOneToOne: false
            referencedRelation: "visitors"
            referencedColumns: ["id", "org_id"]
          },
        ]
      }
      visitors: {
        Row: {
          arrived_at: string | null
          branch_id: string
          converted_at: string | null
          converted_member_id: string | null
          created_at: string
          created_by: string | null
          follow_up_on: string | null
          full_name: string
          id: string
          last_contacted_at: string | null
          interested_plan_id: string | null
          kind: Database["public"]["Enums"]["visitor_kind"]
          note: string | null
          org_id: string
          phone: string
          source: string
          status: Database["public"]["Enums"]["visitor_status"]
          updated_at: string
          visited_on: string
        }
        Insert: {
          arrived_at?: string | null
          branch_id: string
          converted_at?: string | null
          converted_member_id?: string | null
          created_at?: string
          created_by?: string | null
          full_name: string
          follow_up_on?: string | null
          last_contacted_at?: string | null
          id?: string
          interested_plan_id?: string | null
          kind?: Database["public"]["Enums"]["visitor_kind"]
          note?: string | null
          org_id: string
          phone: string
          source?: string
          status?: Database["public"]["Enums"]["visitor_status"]
          updated_at?: string
          visited_on: string
        }
        Update: {
          arrived_at?: string | null
          branch_id?: string
          converted_at?: string | null
          converted_member_id?: string | null
          created_at?: string
          created_by?: string | null
          full_name?: string
          follow_up_on?: string | null
          last_contacted_at?: string | null
          id?: string
          interested_plan_id?: string | null
          kind?: Database["public"]["Enums"]["visitor_kind"]
          note?: string | null
          org_id?: string
          phone?: string
          source?: string
          status?: Database["public"]["Enums"]["visitor_status"]
          updated_at?: string
          visited_on?: string
        }
        Relationships: [
          {
            foreignKeyName: "visitors_branch_id_fkey"
            columns: ["branch_id", "org_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "visitors_converted_member_id_fkey"
            columns: ["converted_member_id", "org_id"]
            isOneToOne: false
            referencedRelation: "member_overview"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "visitors_converted_member_id_fkey"
            columns: ["converted_member_id", "org_id"]
            isOneToOne: false
            referencedRelation: "members"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "visitors_created_by_fkey"
            columns: ["created_by", "org_id"]
            isOneToOne: false
            referencedRelation: "staff"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "visitors_interested_plan_id_fkey"
            columns: ["interested_plan_id", "org_id"]
            isOneToOne: false
            referencedRelation: "membership_plans"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "visitors_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "orgs"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      announcement_overview: {
        Row: {
          audience: Database["public"]["Enums"]["announcement_audience"] | null
          body: string | null
          branch_id: string | null
          branch_name: string | null
          cancelled: number | null
          channel: Database["public"]["Enums"]["notification_channel"] | null
          created_at: string | null
          created_by: string | null
          created_by_name: string | null
          expired_max_days: number | null
          expired_min_days: number | null
          failed: number | null
          id: string | null
          last_sent_at: string | null
          member_statuses: Database["public"]["Enums"]["member_status"][] | null
          org_id: string | null
          queued: number | null
          scheduled_for: string | null
          sent: number | null
          skipped: number | null
          state: string | null
          status: Database["public"]["Enums"]["announcement_status"] | null
          title: string | null
          total: number | null
          visitor_days: number | null
        }
        Relationships: [
          {
            foreignKeyName: "announcements_branch_id_fkey"
            columns: ["branch_id", "org_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "announcements_created_by_fkey"
            columns: ["created_by", "org_id"]
            isOneToOne: false
            referencedRelation: "staff"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "announcements_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "orgs"
            referencedColumns: ["id"]
          },
        ]
      }
      attendance_detail: {
        Row: {
          attended_on: string | null
          branch_id: string | null
          branch_name: string | null
          checked_in_at: string | null
          checked_in_by: string | null
          checked_in_by_name: string | null
          checked_out_at: string | null
          days_to_expiry_at_checkin: number | null
          device_id: string | null
          device_name: string | null
          due_paisa_at_checkin: number | null
          full_name: string | null
          id: string | null
          is_override: boolean | null
          member_code: string | null
          member_id: string | null
          membership_id: string | null
          membership_status_at_checkin:
            | Database["public"]["Enums"]["membership_status"]
            | null
          method: Database["public"]["Enums"]["attendance_method"] | null
          notes: string | null
          org_id: string | null
          override_reason: string | null
          phone: string | null
          photo_path: string | null
        }
        Relationships: [
          {
            foreignKeyName: "attendance_branch_fkey"
            columns: ["branch_id", "org_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "attendance_checked_in_by_fkey"
            columns: ["checked_in_by", "org_id"]
            isOneToOne: false
            referencedRelation: "staff"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "attendance_device_fkey"
            columns: ["device_id", "org_id"]
            isOneToOne: false
            referencedRelation: "devices"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "attendance_member_fkey"
            columns: ["member_id", "org_id"]
            isOneToOne: false
            referencedRelation: "member_overview"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "attendance_member_fkey"
            columns: ["member_id", "org_id"]
            isOneToOne: false
            referencedRelation: "members"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "attendance_membership_fkey"
            columns: ["membership_id", "org_id"]
            isOneToOne: false
            referencedRelation: "memberships"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "attendance_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "orgs"
            referencedColumns: ["id"]
          },
        ]
      }
      card_stock_overview: {
        Row: {
          assigned_at: string | null
          batch_id: string | null
          card_no: number | null
          card_no_text: string | null
          card_uid: string | null
          created_at: string | null
          created_by: string | null
          design_id: string | null
          effective_status: string | null
          holder_kind: string | null
          holder_name: string | null
          id: string | null
          member_code: string | null
          member_id: string | null
          org_id: string | null
          status: Database["public"]["Enums"]["card_stock_status"] | null
          status_reason: string | null
          updated_at: string | null
        }
        Relationships: [
          {
            foreignKeyName: "card_stock_batch_fkey"
            columns: ["batch_id", "org_id"]
            isOneToOne: false
            referencedRelation: "card_batches"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "card_stock_created_by_fkey"
            columns: ["created_by", "org_id"]
            isOneToOne: false
            referencedRelation: "staff"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "card_stock_design_fkey"
            columns: ["design_id", "org_id"]
            isOneToOne: false
            referencedRelation: "card_designs"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "card_stock_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "orgs"
            referencedColumns: ["id"]
          },
        ]
      }
      coupon_overview: {
        Row: {
          amount_paisa: number | null
          audience: Database["public"]["Enums"]["coupon_audience"] | null
          branch_ids: string[] | null
          code: string | null
          collected_paisa: number | null
          created_at: string | null
          created_by: string | null
          discount_given_paisa: number | null
          ends_on: string | null
          ever_used: boolean | null
          expired_max_days: number | null
          expired_min_days: number | null
          id: string | null
          is_active: boolean | null
          kind: Database["public"]["Enums"]["coupon_kind"] | null
          max_discount_paisa: number | null
          max_uses: number | null
          max_uses_per_member: number | null
          min_duration_days: number | null
          min_price_paisa: number | null
          name: string | null
          org_id: string | null
          percent: number | null
          plan_ids: string[] | null
          starts_on: string | null
          state: string | null
          updated_at: string | null
          uses: number | null
        }
        Relationships: [
          {
            foreignKeyName: "coupons_created_by_fkey"
            columns: ["created_by", "org_id"]
            isOneToOne: false
            referencedRelation: "staff"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "coupons_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "orgs"
            referencedColumns: ["id"]
          },
        ]
      }
      member_card_holders: {
        Row: {
          card_kind: string | null
          card_no: number | null
          card_no_text: string | null
          card_since: string | null
          card_uid: string | null
          full_name: string | null
          home_branch_id: string | null
          member_code: string | null
          member_id: string | null
          member_status: Database["public"]["Enums"]["member_status"] | null
          org_id: string | null
          phone: string | null
        }
        Relationships: []
      }
      member_overview: {
        Row: {
          archived_at: string | null
          card_no: number | null
          current_membership_id: string | null
          current_plan_id: string | null
          current_plan_name: string | null
          current_plan_type: Database["public"]["Enums"]["plan_type"] | null
          days_to_expiry: number | null
          due_paisa: number | null
          email: string | null
          freeze_available: number | null
          full_name: string | null
          has_membership_history: boolean | null
          home_branch_id: string | null
          home_branch_name: string | null
          id: string | null
          joined_on: string | null
          last_visit_on: string | null
          left_on: string | null
          member_code: string | null
          membership_end_date: string | null
          membership_start_date: string | null
          membership_status:
            | Database["public"]["Enums"]["membership_status"]
            | null
          oldest_due_on: string | null
          org_id: string | null
          phone: string | null
          photo_path: string | null
          sessions_remaining: number | null
          status: Database["public"]["Enums"]["member_status"] | null
        }
        Relationships: [
          {
            foreignKeyName: "members_home_branch_fkey"
            columns: ["home_branch_id", "org_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "members_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "orgs"
            referencedColumns: ["id"]
          },
        ]
      }
      staff_attendance_detail: {
        Row: {
          attended_on: string | null
          auto_closed: boolean | null
          branch_id: string | null
          branch_name: string | null
          clocked_in_at: string | null
          clocked_out_at: string | null
          device_id: string | null
          device_name: string | null
          id: string | null
          in_source: string | null
          notes: string | null
          org_id: string | null
          out_source: string | null
          staff_id: string | null
          staff_name: string | null
        }
        Relationships: [
          {
            foreignKeyName: "staff_attendance_branch_fkey"
            columns: ["branch_id", "org_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "staff_attendance_device_fkey"
            columns: ["device_id", "org_id"]
            isOneToOne: false
            referencedRelation: "devices"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "staff_attendance_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "orgs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "staff_attendance_staff_fkey"
            columns: ["staff_id", "org_id"]
            isOneToOne: false
            referencedRelation: "staff"
            referencedColumns: ["id", "org_id"]
          },
        ]
      }
    }
    Functions: {
      absent_members: {
        Args: { p_branch_ids?: string[]; p_min_days?: number }
        Returns: {
          band: string
          days_absent: number
          days_to_expiry: number
          due_paisa: number
          ever_visited: boolean
          full_name: string
          home_branch_id: string
          home_branch_name: string
          last_seen_on: string
          member_code: string
          member_id: string
          membership_end_date: string
          phone: string
        }[]
      }
      add_org_holiday: {
        Args: { p_name: string; p_on_date: string }
        Returns: {
          created_at: string
          created_by: string | null
          id: string
          name: string
          on_date: string
          org_id: string
          updated_at: string
        }
        SetofOptions: {
          from: "*"
          to: "org_holidays"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      adjust_membership_dates: {
        Args: {
          p_end_date: string
          p_membership_id: string
          p_reason: string
          p_start_date: string
        }
        Returns: Json
      }
      adjust_membership_discount: {
        Args: {
          p_discount_note?: string
          p_discount_paisa: number
          p_discount_reason: Database["public"]["Enums"]["discount_reason"]
          p_membership_id: string
          p_reason: string
        }
        Returns: Json
      }
      announcement_audience: {
        Args: {
          p_audience: Database["public"]["Enums"]["announcement_audience"]
          p_branch_ids: string[]
          p_channel?: Database["public"]["Enums"]["notification_channel"]
          p_expired_max_days?: number
          p_expired_min_days?: number
          p_member_statuses: Database["public"]["Enums"]["member_status"][]
          p_org_id: string
          p_visitor_days: number
        }
        Returns: {
          branch_id: string
          full_name: string
          kind: string
          recipient_id: string
          to_address: string
          usable: boolean
        }[]
      }
      announcement_audience_count: {
        Args: {
          p_audience: Database["public"]["Enums"]["announcement_audience"]
          p_branch_id?: string
          p_channel?: Database["public"]["Enums"]["notification_channel"]
          p_expired_max_days?: number
          p_expired_min_days?: number
          p_member_statuses?: Database["public"]["Enums"]["member_status"][]
          p_visitor_days?: number
        }
        Returns: {
          members: number
          reachable: number
          total: number
          unusable: number
          visitors: number
        }[]
      }
      announcement_branch_scope: {
        Args: { p_branch_id: string }
        Returns: string[]
      }
      archive_member: {
        Args: { p_member_id: string; p_reason?: string }
        Returns: Json
      }
      arrears_report: {
        Args: { p_branch_ids?: string[] }
        Returns: {
          age_days: number
          bucket: string
          due_paisa: number
          full_name: string
          home_branch_id: string
          home_branch_name: string
          member_code: string
          member_id: string
          oldest_due_on: string
          phone: string
        }[]
      }
      assign_card_stock_to_member: {
        Args: {
          p_card_no: number
          p_card_uid?: string
          p_member_id: string
          p_replace?: boolean
        }
        Returns: {
          assigned_at: string
          assigned_by: string | null
          card_uid: string
          created_at: string
          id: string
          member_id: string
          org_id: string
          revoke_reason: string | null
          revoked_at: string | null
          revoked_by: string | null
          updated_at: string
        }
        SetofOptions: {
          from: "*"
          to: "member_cards"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      assign_member_card: {
        Args: { p_card_uid: string; p_member_id: string; p_replace?: boolean }
        Returns: {
          assigned_at: string
          assigned_by: string | null
          card_uid: string
          created_at: string
          id: string
          member_id: string
          org_id: string
          revoke_reason: string | null
          revoked_at: string | null
          revoked_by: string | null
          updated_at: string
        }
        SetofOptions: {
          from: "*"
          to: "member_cards"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      assign_staff_card: {
        Args: { p_card_uid: string; p_replace?: boolean; p_staff_id: string }
        Returns: {
          assigned_at: string
          assigned_by: string | null
          card_uid: string
          created_at: string
          id: string
          org_id: string
          revoke_reason: string | null
          revoked_at: string | null
          revoked_by: string | null
          staff_id: string
          updated_at: string
        }
        SetofOptions: {
          from: "*"
          to: "staff_cards"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      attendance_banner: {
        Args: {
          p_days_to_expiry: number
          p_member_status: Database["public"]["Enums"]["member_status"]
          p_membership_status: Database["public"]["Enums"]["membership_status"]
          p_sessions_remaining: number
        }
        Returns: string
      }
      attendance_day_summary: {
        Args: { p_branch_ids?: string[]; p_on?: string }
        Returns: {
          attended_on: string
          branch_id: string
          branch_name: string
          check_ins: number
          distinct_members: number
          in_gym_now: number
        }[]
      }
      attendance_snapshot: {
        Args: { p_member_id: string }
        Returns: {
          banner: string
          days_to_expiry: number
          due_paisa: number
          membership_id: string
          membership_status: Database["public"]["Enums"]["membership_status"]
          plan_name: string
          sessions_remaining: number
        }[]
      }
      attendance_trend: {
        Args: {
          p_branch_ids?: string[]
          p_from?: string
          p_group_by?: string
          p_to?: string
        }
        Returns: {
          branch_id: string
          branch_name: string
          check_ins: number
          distinct_members: number
          period: string
        }[]
      }
      auto_app_invite: { Args: { p_member_id: string }; Returns: boolean }
      book_class_session: {
        Args: { p_member_id?: string; p_session_id: string }
        Returns: Json
      }
      book_pt_session: {
        Args: {
          p_duration_minutes?: number
          p_member_id: string
          p_membership_id?: string
          p_notes?: string
          p_scheduled_at: string
          p_trainer_id: string
        }
        Returns: Json
      }
      cancel_announcement: { Args: { p_id: string }; Returns: number }
      cancel_class_booking: {
        Args: { p_booking_id: string; p_reason?: string }
        Returns: Json
      }
      cancel_membership: {
        Args: { p_membership_id: string; p_reason: string }
        Returns: Json
      }
      cancel_notification: { Args: { p_id: string }; Returns: undefined }
      prioritise_notification: { Args: { p_id: string }; Returns: undefined }
      cancel_pending_device_key: {
        Args: { p_device_id: string }
        Returns: Json
      }
      cancel_pt_session: {
        Args: { p_pt_session_id: string; p_reason?: string }
        Returns: Json
      }
      card_placement_is_valid: { Args: { p_placement: Json }; Returns: boolean }
      card_batch_qr_tokens: {
        Args: { p_batch_id: string }
        Returns: {
          card_no: number
          qr_token: string
        }[]
      }
      card_uid_holder_kind: {
        Args: { p_card_uid: string; p_org_id: string }
        Returns: string
      }
      card_uid_holder_kind_internal: {
        Args: { p_card_uid: string; p_org_id: string }
        Returns: string
      }
      check_in_member: {
        Args: {
          p_branch_id: string
          p_member_id: string
          p_method?: Database["public"]["Enums"]["attendance_method"]
          p_notes?: string
          p_override?: boolean
          p_override_reason?: string
        }
        Returns: Json
      }
      check_out_member: { Args: { p_attendance_id: string }; Returns: Json }
      check_coupon: {
        Args: {
          p_branch_id: string
          p_code: string
          p_member_id?: string
          p_plan_id: string
        }
        Returns: Json
      }
      class_cancellation_window_minutes: {
        Args: { p_org_id: string }
        Returns: number
      }
      clear_member_pin: { Args: { p_member_id: string }; Returns: Json }
      clear_notification_credential: {
        Args: { p_provider_id: string }
        Returns: undefined
      }
      clear_unassigned_card_scans: {
        Args: { p_card_uid: string }
        Returns: number
      }
      complete_pt_session: { Args: { p_pt_session_id: string }; Returns: Json }
      convert_visitor: {
        Args: { p_member_id: string; p_visitor_id: string }
        Returns: Json
      }
      coupon_discount_report: {
        Args: { p_branch_ids?: string[]; p_from?: string; p_to?: string }
        Returns: {
          code: string
          discount_paisa: number
          uses: number
        }[]
      }
      create_card_stock_range: {
        Args: { p_design_id?: string; p_from: number; p_to: number }
        Returns: Json
      }
      create_org_with_owner: {
        Args: {
          p_branch_name: string
          p_org_name: string
          p_owner_name: string
        }
        Returns: string
      }
      current_member: {
        Args: never
        Returns: {
          currency: string
          email: string
          full_name: string
          home_branch_id: string
          home_branch_name: string
          member_code: string
          member_id: string
          org_id: string
          org_name: string
          phone: string
          status: Database["public"]["Enums"]["member_status"]
          timezone: string
        }[]
      }
      get_my_permissions: { Args: never; Returns: string[] }
      has_permission: { Args: { _key: string }; Returns: boolean }
      save_staff_role: {
        Args: {
          _base_role?: Database["public"]["Enums"]["staff_role"]
          _color: string
          _description: string
          _id: string
          _name: string
          _permission_keys?: string[]
        }
        Returns: string
      }
      current_staff: {
        Args: never
        Returns: {
          branch_ids: string[]
          email: string
          full_name: string
          org_id: string
          org_legal_name: string
          org_name: string
          role: Database["public"]["Enums"]["staff_role"]
          staff_id: string
        }[]
      }
      custom_access_token_hook: { Args: { event: Json }; Returns: Json }
      daily_collection: {
        Args: { p_branch_ids?: string[]; p_on?: string; p_to?: string }
        Returns: {
          amount_paisa: number
          branch_id: string
          branch_name: string
          kind: Database["public"]["Enums"]["payment_kind"]
          method: Database["public"]["Enums"]["payment_method"]
          staff_id: string
          staff_name: string
          txn_count: number
        }[]
      }
      daily_collection_detail: {
        Args: { p_branch_ids?: string[]; p_on?: string; p_to?: string }
        Returns: {
          amount_paisa: number
          branch_id: string
          branch_name: string
          invoice_id: string
          invoice_no: string
          kind: Database["public"]["Enums"]["payment_kind"]
          member_code: string
          member_due_paisa: number
          member_id: string
          member_name: string
          member_phone: string
          method: Database["public"]["Enums"]["payment_method"]
          paid_at: string
          payment_id: string
          reason: string
          reference_no: string
          staff_id: string
          staff_name: string
        }[]
      }
      daily_collection_summary: {
        Args: { p_branch_ids?: string[]; p_on?: string; p_to?: string }
        Returns: {
          billed_discount_paisa: number
          billed_due_paisa: number
          billed_paisa: number
          branch_id: string
          branch_name: string
          cash_paisa: number
          digital_paisa: number
          distinct_payers: number
          gross_paisa: number
          invoice_count: number
          net_paisa: number
          on_date: string
          payment_count: number
          refund_count: number
          refunds_paisa: number
          reversal_count: number
          reversals_paisa: number
          txn_count: number
        }[]
      }
      delete_card_design: { Args: { p_id: string }; Returns: string }
      discount_report: {
        Args: { p_branch_ids?: string[]; p_from?: string; p_to?: string }
        Returns: {
          branch_id: string
          branch_name: string
          discount_paisa: number
          invoice_count: number
          net_billed_paisa: number
          reason: Database["public"]["Enums"]["discount_reason"]
          subtotal_paisa: number
        }[]
      }
      dismiss_visitor_member_match: {
        Args: { p_member_id: string; p_visitor_id: string }
        Returns: Json
      }
      door_member_tap: {
        Args: {
          p_device_id: string
          p_member_id: string
          p_method: Database["public"]["Enums"]["attendance_method"]
        }
        Returns: Json
      }
      door_qr_code: {
        Args: { p_qr_id: number; p_secret: string; p_window: number }
        Returns: string
      }
      eligible_coupons: {
        Args: { p_branch_id: string; p_member_id?: string; p_plan_id: string }
        Returns: {
          code: string
          discount_paisa: number
          name: string
        }[]
      }
      enqueue_birthday_greetings: { Args: never; Returns: number }
      enqueue_dues_reminders: { Args: never; Returns: number }
      enqueue_notification: {
        Args: {
          p_body: string
          p_branch_id?: string
          p_channel: Database["public"]["Enums"]["notification_channel"]
          p_dedupe_key?: string
          p_event: Database["public"]["Enums"]["notification_event"]
          p_member_id?: string
          p_staff_id?: string
          p_subject?: string
          p_to: string
          p_visitor_id?: string
        }
        Returns: string
      }
      enqueue_notifications: { Args: never; Returns: Json }
      enqueue_renewal_reminders: { Args: never; Returns: number }
      enqueue_visitor_follow_ups: { Args: never; Returns: number }
      file_renewal_request: {
        Args: {
          p_member_id: string
          p_note: string
          p_org_id: string
          p_phone: string
          p_stock_id: string
        }
        Returns: string
      }
      format_card_no: { Args: { p_no: number }; Returns: string }
      format_paisa: {
        Args: { p_currency?: string; p_paisa: number }
        Returns: string
      }
      freeze_membership: {
        Args: {
          p_frozen_until?: string
          p_membership_id: string
          p_notes?: string
        }
        Returns: Json
      }
      generate_class_sessions: { Args: { p_class_id: string }; Returns: number }
      handle_pin_reset_request: {
        Args: { p_request_id: string }
        Returns: undefined
      }
      handle_renewal_request: {
        Args: {
          p_note?: string
          p_request_id: string
          p_status: Database["public"]["Enums"]["renewal_request_status"]
        }
        Returns: {
          card_stock_id: string | null
          created_at: string
          handled_at: string | null
          handled_by: string | null
          handled_note: string | null
          id: string
          last_requested_at: string
          member_id: string
          note: string | null
          org_id: string
          phone: string | null
          request_count: number
          requested_at: string
          status: Database["public"]["Enums"]["renewal_request_status"]
          updated_at: string
        }
        SetofOptions: {
          from: "*"
          to: "renewal_requests"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      has_branch_access: {
        Args: { target_branch_id: string }
        Returns: boolean
      }
      in_gym_now: {
        Args: { p_branch_ids?: string[] }
        Returns: {
          attendance_id: string
          branch_id: string
          branch_name: string
          checked_in_at: string
          days_to_expiry: number
          due_paisa: number
          full_name: string
          member_code: string
          member_id: string
          membership_status: Database["public"]["Enums"]["membership_status"]
          minutes_in: number
          phone: string
          photo_path: string
        }[]
      }
      pin_messages_waiting: {
        Args: { p_branch_ids?: string[] }
        Returns: {
          attempts: number
          body: string
          branch_id: string | null
          channel: Database["public"]["Enums"]["notification_channel"]
          created_at: string
          created_by: string | null
          event: Database["public"]["Enums"]["notification_event"]
          id: string
          next_attempt_at: string
          priority_at: string
          retry_window_started_at: string
          scheduled_for: string
          sent_at: string
          last_error: string | null
          member_id: string | null
          route: string | null
          status: Database["public"]["Enums"]["notification_status"]
          to_address: string
        }[]
      }
      app_invite_bulk_count: {
        Args: {
          p_audience: string
          p_channel?: Database["public"]["Enums"]["notification_channel"]
          p_gap_days?: number
          p_reminder?: boolean
        }
        Returns: Json
      }
      app_reminder_preview: {
        Args: { p_custom_body?: string; p_member_id: string }
        Returns: Json
      }
      invite_members_to_app_bulk: {
        Args: {
          p_audience: string
          p_channel?: Database["public"]["Enums"]["notification_channel"]
          p_custom_body?: string
          p_format?: string
          p_gap_days?: number
          p_limit?: number
        }
        Returns: Json
      }
      app_invite_preview: {
        Args: {
          p_channel?: Database["public"]["Enums"]["notification_channel"]
          p_custom_body?: string
          p_format: string
          p_member_id: string
        }
        Returns: Json
      }
      invite_member: {
        Args: { p_email: string; p_member_id: string }
        Returns: string
      }
      invite_member_to_app: {
        Args: {
          p_channel?: Database["public"]["Enums"]["notification_channel"]
          p_custom_body?: string
          p_format?: string
          p_member_id: string
        }
        Returns: Json
      }
      is_org_member: { Args: { target_org_id: string }; Returns: boolean }
      jwt_branch_ids: { Args: never; Returns: string[] }
      jwt_can_announce: { Args: never; Returns: boolean }
      jwt_can_serve_members: { Args: never; Returns: boolean }
      jwt_claims: { Args: never; Returns: Json }
      jwt_is_member: { Args: never; Returns: boolean }
      jwt_is_owner: { Args: never; Returns: boolean }
      jwt_is_staff: { Args: never; Returns: boolean }
      jwt_member_id: { Args: never; Returns: string }
      jwt_org_id: { Args: never; Returns: string }
      jwt_staff_id: { Args: never; Returns: string }
      jwt_staff_role: {
        Args: never
        Returns: Database["public"]["Enums"]["staff_role"]
      }
      lapsed_members: {
        Args: { p_branch_ids?: string[] }
        Returns: {
          days_since_end: number
          due_paisa: number
          full_name: string
          home_branch_id: string
          home_branch_name: string
          last_end_date: string
          last_plan_name: string
          last_price_paisa: number
          last_seen_on: string
          left_on: string
          left_reason: string
          member_code: string
          member_id: string
          opted_out: boolean
          phone: string
          status: Database["public"]["Enums"]["member_status"]
        }[]
      }
      link_card_stock_uid: {
        Args: { p_card_no: number; p_card_uid: string }
        Returns: {
          batch_id: string | null
          card_no: number
          card_uid: string | null
          created_at: string
          created_by: string | null
          design_id: string | null
          id: string
          org_id: string
          qr_token: string
          status: Database["public"]["Enums"]["card_stock_status"]
          status_reason: string | null
          updated_at: string
        }
        SetofOptions: {
          from: "*"
          to: "card_stock"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      link_member_account: { Args: never; Returns: string }
      link_staff_account: { Args: never; Returns: string }
      link_staff_account_by_email: {
        Args: { p_staff_id: string }
        Returns: string
      }
      mark_session_attendance: {
        Args: { p_attended: boolean; p_booking_id: string }
        Returns: Json
      }
      mark_visitor_arrived: { Args: { p_visitor_id: string }; Returns: undefined }
      mask_name: { Args: { p_name: string }; Returns: string }
      materialize_class_sessions: {
        Args: { p_class_id?: string; p_days?: number }
        Returns: number
      }
      membership_already_frozen: {
        Args: { p_membership_id: string }
        Returns: boolean
      }
      membership_freeze_allowance: {
        Args: { p_membership_id: string }
        Returns: number
      }
      member_computed_status: {
        Args: { p_left_on: string; p_member_id: string }
        Returns: Database["public"]["Enums"]["member_status"]
      }
      member_door_check_in: { Args: { p_payload: string }; Returns: Json }
      member_has_renewed: { Args: { p_member_id: string }; Returns: boolean }
      member_is_contactable: { Args: { p_member_id: string }; Returns: boolean }
      member_last_plan: {
        Args: { p_member_id: string }
        Returns: {
          days_since_end: number
          end_date: string
          plan_name: string
          price_paisa: number
        }[]
      }
      member_login_lookup: {
        Args: { p_identifier: string; p_org_slug: string }
        Returns: string
      }
      member_message_target: {
        Args: {
          p_channel?: Database["public"]["Enums"]["notification_channel"]
          p_member_id: string
        }
        Returns: {
          branch_id: string
          full_name: string
          locale: string
          opt_out: boolean
          org_id: string
          raw_address: string
          reachable: boolean
          to_address: string
          vars: Json
        }[]
      }
      member_notification_preview: {
        Args: {
          p_channel?: Database["public"]["Enums"]["notification_channel"]
          p_event: Database["public"]["Enums"]["notification_event"]
          p_member_id: string
        }
        Returns: {
          body: string
          has_gateway: boolean
          opt_out: boolean
          reachable: boolean
          subject: string
          to_address: string
        }[]
      }
      member_pin_audit: {
        Args: {
          p_after: boolean
          p_before: boolean
          p_member: Database["public"]["Tables"]["members"]["Row"]
        }
        Returns: undefined
      }
      member_pin_authorize: {
        Args: { p_member_id: string }
        Returns: {
          accepted_at: string | null
          address: string | null
          archived_at: string | null
          archived_by: string | null
          archived_reason: string | null
          auth_user_id: string | null
          created_at: string
          created_by: string | null
          date_of_birth: string | null
          email: string | null
          emergency_contact_name: string | null
          emergency_contact_phone: string | null
          full_name: string
          gender: Database["public"]["Enums"]["member_gender"] | null
          home_branch_id: string
          id: string
          invited_at: string | null
          invited_by: string | null
          joined_on: string
          left_on: string | null
          left_reason: string | null
          member_code: string
          notes: string | null
          notifications_opt_out: boolean
          org_id: string
          phone: string
          photo_path: string | null
          status: Database["public"]["Enums"]["member_status"]
          updated_at: string
        }
        SetofOptions: {
          from: "*"
          to: "members"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      member_pin_status: { Args: { p_member_id: string }; Returns: Json }
      membership_movement: {
        Args: {
          p_branch_ids?: string[]
          p_from?: string
          p_group_by?: string
          p_to?: string
        }
        Returns: {
          branch_id: string
          branch_name: string
          churned: number
          expiries: number
          new_members: number
          period: string
          renewals: number
        }[]
      }
      mint_qr_token: {
        Args: { p_member_id?: string; p_ttl_seconds?: number }
        Returns: Json
      }
      my_attendance_calendar: {
        Args: { p_month: number; p_year: number }
        Returns: Json
      }
      my_card: { Args: never; Returns: Json }
      my_renewal_request: { Args: never; Returns: Json }
      nepal_mobile_carrier: { Args: { p_to: string }; Returns: string }
      new_device_key: { Args: never; Returns: string }
      next_free_card_no: { Args: never; Returns: number }
      next_org_counter: {
        Args: { p_counter: string; p_org_id: string }
        Returns: number
      }
      normalise_msisdn: { Args: { p_phone: string }; Returns: string }
      normalize_card_uid: { Args: { p_card_uid: string }; Returns: string }
      notification_balance_url: {
        Args: {
          p_provider: Database["public"]["Enums"]["notification_provider"]
          p_secret: string
        }
        Returns: string
      }
      notification_credential: {
        Args: { p_provider_id: string }
        Returns: string
      }
      notification_default_template: {
        Args: {
          p_channel: Database["public"]["Enums"]["notification_channel"]
          p_event: Database["public"]["Enums"]["notification_event"]
          p_locale?: string
        }
        Returns: {
          body: string
          subject: string
        }[]
      }
      notification_has_credential: {
        Args: { p_provider_id: string }
        Returns: boolean
      }
      notification_interpolate: {
        Args: { p_obj: Json; p_vars: Json }
        Returns: Json
      }
      notification_request: {
        Args: {
          p_body: string
          p_config: Json
          p_endpoint: string
          p_provider: Database["public"]["Enums"]["notification_provider"]
          p_secret: string
          p_sender: string
          p_subject: string
          p_to: string
        }
        Returns: Json
      }
      notification_response_ok: {
        Args: {
          p_body: string
          p_provider: Database["public"]["Enums"]["notification_provider"]
          p_status: number
        }
        Returns: Json
      }
      notification_secret_name: {
        Args: { p_provider_id: string }
        Returns: string
      }
      notification_template_preview: {
        Args: {
          p_channel: Database["public"]["Enums"]["notification_channel"]
          p_event: Database["public"]["Enums"]["notification_event"]
          p_locale?: string
          p_org_id: string
        }
        Returns: {
          body: string
          subject: string
          template_id: string
        }[]
      }
      org_notification_locale: { Args: { p_org_id: string }; Returns: string }
      org_snapshot: {
        Args: { p_branch_ids?: string[] }
        Returns: {
          active_members: number
          branch_id: string
          branch_name: string
          check_ins_today: number
          collected_today_paisa: number
          dues_paisa: number
          expiring_7d: number
        }[]
      }
      org_today: { Args: { p_org_id: string }; Returns: string }
      parse_card_no: { Args: { p_text: string }; Returns: number }
      phone_conversations: {
        Args: { p_limit?: number; p_search?: string }
        Returns: Json
      }
      phone_mark_calls_seen: { Args: never; Returns: number }
      phone_mark_read: { Args: { p_msisdn: string }; Returns: number }
      phone_send: { Args: { p_body: string; p_to: string }; Returns: Json }
      phone_set_opt_out: {
        Args: { p_msisdn: string; p_out: boolean }
        Returns: undefined
      }
      phone_thread: {
        Args: { p_limit?: number; p_msisdn: string }
        Returns: Json
      }
      phone_unread_counts: { Args: never; Returns: Json }
      plan_mix: {
        Args: { p_branch_ids?: string[] }
        Returns: {
          active_memberships: number
          branch_id: string
          branch_name: string
          plan_id: string
          plan_kind: string
          plan_name: string
          revenue_paisa: number
          share_pct: number
        }[]
      }
      plan_sold_at: {
        Args: { p_branch_id: string; p_plan_id: string }
        Returns: boolean
      }
      public_app_links: { Args: { p_org_slug: string }; Returns: Json }
      public_card_balance: {
        Args: { p_org_slug: string; p_token: string }
        Returns: Json
      }
      public_card_lookup: {
        Args: { p_card_no: number; p_org_slug: string }
        Returns: {
          full_name: string
          member_id: string
          org_id: string
          outcome: string
          stock_id: string
        }[]
      }
      public_card_lookup_by_token: {
        Args: { p_org_slug: string; p_token: string }
        Returns: {
          card_no: number
          full_name: string
          member_id: string
          org_id: string
          outcome: string
          stock_id: string
        }[]
      }
      public_renewal_request: {
        Args: {
          p_note?: string
          p_org_slug: string
          p_phone?: string
          p_token: string
        }
        Returns: Json
      }
      qr_sign: { Args: { p_key: string; p_payload: string }; Returns: string }
      qr_signing_key: { Args: never; Returns: string }
      queue_device_command: {
        Args: {
          p_args?: Json
          p_command: Database["public"]["Enums"]["device_command_kind"]
          p_device_id: string
        }
        Returns: Json
      }
      reactivate_member: { Args: { p_member_id: string }; Returns: Json }
      read_notification_gateway_balance: {
        Args: { p_provider_id: string }
        Returns: Json
      }
      reap_notification_responses: {
        Args: { p_limit?: number }
        Returns: number
      }
      record_payment: {
        Args: {
          p_amount_paisa: number
          p_invoice_id: string
          p_method?: Database["public"]["Enums"]["payment_method"]
          p_notes?: string
          p_reference_no?: string
        }
        Returns: Json
      }
      refund_payment: {
        Args: {
          p_amount_paisa: number
          p_method?: Database["public"]["Enums"]["payment_method"]
          p_payment_id: string
          p_reason: string
          p_reference_no?: string
        }
        Returns: Json
      }
      register_device: {
        Args: { p_branch_id: string; p_name: string }
        Returns: Json
      }
      register_device_token: {
        Args: { p_app_version?: string; p_platform: string; p_token: string }
        Returns: string
      }
      register_member: {
        Args: {
          p_address?: string
          p_amount_paid_paisa?: number
          p_blood_group?: string
          p_coupon_code?: string
          p_date_of_birth?: string
          p_discount_note?: string
          p_discount_paisa?: number
          p_discount_reason?: Database["public"]["Enums"]["discount_reason"]
          p_email?: string
          p_emergency_contact_name?: string
          p_emergency_contact_phone?: string
          p_full_name: string
          p_gender?: Database["public"]["Enums"]["member_gender"]
          p_home_branch_id: string
          p_method?: Database["public"]["Enums"]["payment_method"]
          p_notes?: string
          p_payments?: Json
          p_phone: string
          p_plan_id?: string
          p_profession?: string
          p_reference_no?: string
          p_start_date?: string
        }
        Returns: Json
      }
      remove_org_holiday: { Args: { p_id: string }; Returns: undefined }
      render_notification_template: {
        Args: { p_body: string; p_vars: Json }
        Returns: string
      }
      renew_membership: {
        Args: {
          p_amount_paid_paisa?: number
          p_branch_id: string
          p_coupon_code?: string
          p_discount_note?: string
          p_discount_paisa?: number
          p_discount_reason?: Database["public"]["Enums"]["discount_reason"]
          p_member_id: string
          p_method?: Database["public"]["Enums"]["payment_method"]
          p_notes?: string
          p_payments?: Json
          p_plan_id: string
          p_reference_no?: string
          p_start_date?: string
        }
        Returns: Json
      }
      replace_device_key_now: { Args: { p_device_id: string }; Returns: Json }
      report_period: {
        Args: { p_group_by: string; p_on: string }
        Returns: string
      }
      request_notification_gateway_balance: {
        Args: { p_provider_id: string }
        Returns: undefined
      }
      request_renewal: {
        Args: { p_note?: string; p_phone?: string }
        Returns: Json
      }
      reschedule_class_session: {
        Args: { p_ends_at: string; p_session_id: string; p_starts_at: string }
        Returns: Json
      }
      resolve_notification_template: {
        Args: {
          p_channel: Database["public"]["Enums"]["notification_channel"]
          p_event: Database["public"]["Enums"]["notification_event"]
          p_locale?: string
          p_org_id: string
        }
        Returns: {
          body: string
          subject: string
          template_id: string
        }[]
      }
      restore_member: { Args: { p_member_id: string }; Returns: Json }
      device_report_ip: {
        Args: { p_ip: string; p_key_hash: string }
        Returns: undefined
      }
      dashboard_today: { Args: { p_branch_ids?: string[] }; Returns: Json }
      reports_overview: { Args: { p_branch_ids?: string[] }; Returns: Json }
      retry_notification: { Args: { p_id: string }; Returns: undefined }
      revenue_report: {
        Args: {
          p_branch_ids?: string[]
          p_from?: string
          p_group_by?: string
          p_to?: string
        }
        Returns: {
          branch_id: string
          branch_name: string
          gross_paisa: number
          method: Database["public"]["Enums"]["payment_method"]
          net_paisa: number
          period: string
          refunds_paisa: number
          reversals_paisa: number
          txn_count: number
        }[]
      }
      reverse_payment: {
        Args: {
          p_amount_paisa?: number
          p_payment_id: string
          p_reason: string
        }
        Returns: Json
      }
      revoke_device_token: { Args: { p_token: string }; Returns: undefined }
      revoke_member_card: {
        Args: { p_member_id: string; p_reason: string }
        Returns: {
          assigned_at: string
          assigned_by: string | null
          card_uid: string
          created_at: string
          id: string
          member_id: string
          org_id: string
          revoke_reason: string | null
          revoked_at: string | null
          revoked_by: string | null
          updated_at: string
        }
        SetofOptions: {
          from: "*"
          to: "member_cards"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      revoke_staff_card: {
        Args: { p_reason: string; p_staff_id: string }
        Returns: {
          assigned_at: string
          assigned_by: string | null
          card_uid: string
          created_at: string
          id: string
          org_id: string
          revoke_reason: string | null
          revoked_at: string | null
          revoked_by: string | null
          staff_id: string
          updated_at: string
        }
        SetofOptions: {
          from: "*"
          to: "staff_cards"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      rfid_check_in: {
        Args: { p_card_uid: string; p_key_hash: string; p_scanned_at?: string }
        Returns: Json
      }
      rfid_log_offline: {
        Args: { p_events: Json; p_key_hash: string }
        Returns: Json
      }
      rfid_open_ended_date: { Args: never; Returns: string }
      rfid_poll_unlock: { Args: { p_key_hash: string }; Returns: Json }
      rfid_qr_config: { Args: { p_key_hash: string }; Returns: Json }
      rfid_sync_cards: {
        Args: { p_after?: string; p_key_hash: string; p_limit?: number }
        Returns: Json
      }
      rotate_device_key: { Args: { p_device_id: string }; Returns: Json }
      sale_fees: {
        Args: { p_is_first: boolean; p_plan_id: string }
        Returns: {
          charge_rule: Database["public"]["Enums"]["fee_charge_rule"]
          charged_paisa: number
          fee_id: string
          name: string
          sort_order: number
          waived_paisa: number
        }[]
      }
      save_card_design: {
        Args: {
          p_height: number
          p_id: string
          p_image_path: string
          p_label_prefix: string
          p_name: string
          p_placement: Json
          p_width: number
        }
        Returns: string
      }
      seed_notification_rules: {
        Args: { p_org_id: string }
        Returns: undefined
      }
      send_announcement: {
        Args: {
          p_audience: Database["public"]["Enums"]["announcement_audience"]
          p_body: string
          p_branch_id?: string
          p_channel?: Database["public"]["Enums"]["notification_channel"]
          p_expired_max_days?: number
          p_expired_min_days?: number
          p_member_statuses?: Database["public"]["Enums"]["member_status"][]
          p_request_id?: string
          p_scheduled_for?: string
          p_title: string
          p_visitor_days?: number
        }
        Returns: string
      }
      send_announcement_test: {
        Args: {
          p_body: string
          p_channel?: Database["public"]["Enums"]["notification_channel"]
          p_title?: string
          p_to: string
        }
        Returns: string
      }
      send_member_notification: {
        Args: {
          p_body?: string
          p_channel?: Database["public"]["Enums"]["notification_channel"]
          p_event: Database["public"]["Enums"]["notification_event"]
          p_member_id: string
          p_subject?: string
        }
        Returns: string
      }
      send_notification_batch: { Args: { p_limit?: number }; Returns: number }
      send_notification_now: {
        Args: {
          p_event: Database["public"]["Enums"]["notification_event"]
          p_include_recent?: boolean
        }
        Returns: Json
      }
      send_now_preview: {
        Args: { p_event: Database["public"]["Enums"]["notification_event"] }
        Returns: Json
      }
      send_visitor_notification: {
        Args: {
          p_body?: string
          p_channel?: Database["public"]["Enums"]["notification_channel"]
          p_event: Database["public"]["Enums"]["notification_event"]
          p_subject?: string
          p_visitor_id: string
        }
        Returns: string
      }
      set_call_forwarding: {
        Args: { p_after_sec?: number; p_device_id: string; p_number: string }
        Returns: Json
      }
      set_card_stock_status: {
        Args: {
          p_card_no: number
          p_reason?: string
          p_status: Database["public"]["Enums"]["card_stock_status"]
        }
        Returns: {
          batch_id: string | null
          card_no: number
          card_uid: string | null
          created_at: string
          created_by: string | null
          design_id: string | null
          id: string
          org_id: string
          qr_token: string
          status: Database["public"]["Enums"]["card_stock_status"]
          status_reason: string | null
          updated_at: string
        }
        SetofOptions: {
          from: "*"
          to: "card_stock"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      set_device_sms_modem: {
        Args: { p_device_id: string; p_on: boolean }
        Returns: Json
      }
      set_member_left: {
        Args: { p_left_on?: string; p_member_id: string; p_reason?: string }
        Returns: Json
      }
      send_member_pin_sms: {
        Args: { p_member_id: string }
        Returns: Json
      }
      set_member_pin: {
        Args: { p_member_id: string; p_pin?: string }
        Returns: Json
      }
      set_notification_credential: {
        Args: { p_provider_id: string; p_secret: string }
        Returns: undefined
      }
      set_org_setting: { Args: { _key: string; _value: Json }; Returns: Json }
      set_sms_delivery_reports: {
        Args: { p_device_id: string; p_on: boolean }
        Returns: undefined
      }
      settle_invoice: { Args: { p_invoice_id: string }; Returns: undefined }
      sms_route: { Args: { p_org_id: string }; Returns: string }
      staff_attendance_summary: {
        Args: { p_from?: string; p_staff_id: string; p_to?: string }
        Returns: {
          days_in_range: number
          forgotten_shifts_in_range: number
          last_attended_on: string
          last_clock_in_at: string
          lifetime_days: number
          minutes_in_range: number
          on_shift: boolean
          open_shifts_in_range: number
        }[]
      }
      staff_clock_tap: {
        Args: {
          p_at?: string
          p_branch_id: string
          p_device_id: string
          p_org_id: string
          p_source?: string
          p_staff_id: string
        }
        Returns: Json
      }
      storage_object_member: { Args: { object_name: string }; Returns: string }
      storage_object_org: { Args: { object_name: string }; Returns: string }
      sweep_membership_expiry: {
        Args: never
        Returns: {
          expired: number
          members_touched: number
          started: number
          unfrozen: number
        }[]
      }
      trainer_utilization: {
        Args: { p_branch_ids?: string[]; p_from?: string; p_to?: string }
        Returns: {
          attended: number
          branch_id: string
          branch_name: string
          class_hours: number
          classes_held: number
          fill_pct: number
          no_shows: number
          pt_completed: number
          pt_hours: number
          pt_scheduled: number
          seats_available: number
          seats_filled: number
          trainer_id: string
          trainer_name: string
        }[]
      }
      try_jsonb: { Args: { p_text: string }; Returns: Json }
      visitor_member_matches: {
        Args: { p_branch_ids?: string[]; p_joined_since?: string }
        Returns: {
          joined_on: string
          member_code: string
          member_id: string
          member_name: string
          phone: string
          visitor_id: string
          visitor_name: string
        }[]
      }
      undo_check_in: { Args: { p_attendance_id: string }; Returns: Json }
      unfreeze_membership: { Args: { p_membership_id: string }; Returns: Json }
      update_device: {
        Args: {
          p_device_id: string
          p_name?: string
          p_status?: Database["public"]["Enums"]["device_status"]
        }
        Returns: Json
      }
      update_sms_modem_settings: {
        Args: {
          p_balance_ussd?: string
          p_daily_limit?: number
          p_device_id: string
          p_enabled?: boolean
          p_fallback_after_min?: number
          p_max_sim_attempts?: number
          p_network_pause_min?: number
          p_send_gap_sec?: number
        }
        Returns: Json
      }
      validate_class_recurrence: {
        Args: { p_recurrence: Json }
        Returns: boolean
      }
      verify_member_pin: {
        Args: { p_member_id: string; p_pin: string }
        Returns: Json
      }
      verify_qr_token: { Args: { p_token: string }; Returns: Json }
      visitor_message_target: {
        Args: {
          p_channel?: Database["public"]["Enums"]["notification_channel"]
          p_visitor_id: string
        }
        Returns: {
          branch_id: string
          full_name: string
          locale: string
          org_id: string
          raw_address: string
          reachable: boolean
          to_address: string
          vars: Json
        }[]
      }
      visitor_notification_preview: {
        Args: {
          p_channel?: Database["public"]["Enums"]["notification_channel"]
          p_event: Database["public"]["Enums"]["notification_event"]
          p_visitor_id: string
        }
        Returns: {
          body: string
          has_gateway: boolean
          reachable: boolean
          subject: string
          to_address: string
        }[]
      }
    }
    Enums: {
      announcement_audience: "members" | "visitors" | "both"
      announcement_status: "scheduled" | "sending" | "cancelled"
      attendance_method: "manual" | "qr" | "card" | "biometric"
      branch_status: "active" | "inactive"
      card_stock_status: "free" | "lost" | "retired"
      class_booking_status:
        | "booked"
        | "waitlisted"
        | "cancelled"
        | "attended"
        | "no_show"
      class_session_status: "scheduled" | "cancelled"
      coupon_audience: "anyone" | "new" | "renewing" | "expired"
      coupon_kind: "fixed" | "percent"
      device_command_kind:
        | "restart_sim"
        | "restart_device"
        | "check_balance"
        | "test_sms"
        | "set_call_forward"
        | "clear_call_forward"
        | "check_call_forward"
        | "check_smsc"
        | "set_smsc"
      device_command_status:
        | "queued"
        | "picked"
        | "done"
        | "failed"
        | "expired"
      device_platform: "ios" | "android"
      device_status: "active" | "disabled"
      discount_reason:
        | "festival"
        | "student"
        | "staff_referral"
        | "friend_referral"
        | "corporate"
        | "requested"
        | "other"
      fee_charge_rule: "once" | "every_sale"
      invoice_status: "unpaid" | "partial" | "paid" | "void"
      member_gender: "male" | "female" | "other"
      member_status: "active" | "expired" | "frozen" | "left"
      membership_status:
        | "upcoming"
        | "active"
        | "frozen"
        | "expired"
        | "cancelled"
      notification_channel: "sms" | "viber" | "email"
      notification_event:
        | "renewal_reminder"
        | "dues_reminder"
        | "birthday_greeting"
        | "staff_invite"
        | "test_message"
        | "custom_message"
        | "visitor_welcome"
        | "visitor_follow_up"
        | "announcement"
        | "member_welcome"
        | "payment_received"
        | "dues_cleared"
        | "membership_renewed"
        | "pin_reset"
        | "app_invite"
        | "app_invite_ios"
        | "app_invite_android"
      notification_provider:
        | "sparrow_sms"
        | "aakash_sms"
        | "viber_business"
        | "resend_email"
        | "custom_http"
        | "log_only"
        | "smspasal_sms"
        | "device_sim"
      notification_status:
        | "queued"
        | "sending"
        | "sent"
        | "failed"
        | "cancelled"
        | "skipped"
      org_status: "active" | "suspended" | "cancelled"
      payment_kind: "payment" | "refund" | "reversal"
      payment_method: "cash" | "esewa" | "khalti" | "fonepay" | "bank" | "card"
      plan_type: "time" | "session_pack"
      pt_session_status: "scheduled" | "completed" | "cancelled"
      pin_reset_request_status: "pending" | "done" | "rejected"
      renewal_request_status: "pending" | "done" | "rejected"
      staff_role: "owner" | "manager" | "front_desk" | "trainer"
      staff_status: "invited" | "active" | "inactive"
      visitor_kind: "enquiry" | "guest"
      visitor_status: "new" | "contacted" | "converted" | "lost"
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
    Enums: {
      announcement_audience: ["members", "visitors", "both"],
      announcement_status: ["scheduled", "sending", "cancelled"],
      attendance_method: ["manual", "qr", "card", "biometric"],
      branch_status: ["active", "inactive"],
      card_stock_status: ["free", "lost", "retired"],
      class_booking_status: [
        "booked",
        "waitlisted",
        "cancelled",
        "attended",
        "no_show",
      ],
      class_session_status: ["scheduled", "cancelled"],
      coupon_audience: ["anyone", "new", "renewing", "expired"],
      coupon_kind: ["fixed", "percent"],
      device_command_kind: [
        "restart_sim",
        "restart_device",
        "check_balance",
        "test_sms",
        "set_call_forward",
        "clear_call_forward",
        "check_call_forward",
        "check_smsc",
        "set_smsc",
      ],
      device_command_status: ["queued", "picked", "done", "failed", "expired"],
      device_platform: ["ios", "android"],
      device_status: ["active", "disabled"],
      discount_reason: [
        "festival",
        "student",
        "staff_referral",
        "friend_referral",
        "corporate",
        "requested",
        "other",
      ],
      fee_charge_rule: ["once", "every_sale"],
      invoice_status: ["unpaid", "partial", "paid", "void"],
      member_gender: ["male", "female", "other"],
      member_status: ["active", "expired", "frozen", "left"],
      membership_status: [
        "upcoming",
        "active",
        "frozen",
        "expired",
        "cancelled",
      ],
      notification_channel: ["sms", "viber", "email"],
      notification_event: [
        "renewal_reminder",
        "dues_reminder",
        "birthday_greeting",
        "staff_invite",
        "test_message",
        "custom_message",
        "visitor_welcome",
        "visitor_follow_up",
        "announcement",
        "member_welcome",
        "payment_received",
        "dues_cleared",
        "membership_renewed",
        "pin_reset",
        "app_invite",
        "app_invite_ios",
        "app_invite_android",
      ],
      notification_provider: [
        "sparrow_sms",
        "aakash_sms",
        "viber_business",
        "resend_email",
        "custom_http",
        "log_only",
        "smspasal_sms",
        "device_sim",
      ],
      notification_status: [
        "queued",
        "sending",
        "sent",
        "failed",
        "cancelled",
        "skipped",
      ],
      org_status: ["active", "suspended", "cancelled"],
      payment_kind: ["payment", "refund", "reversal"],
      payment_method: ["cash", "esewa", "khalti", "fonepay", "bank", "card"],
      plan_type: ["time", "session_pack"],
      pt_session_status: ["scheduled", "completed", "cancelled"],
      pin_reset_request_status: ["pending", "done", "rejected"],
      renewal_request_status: ["pending", "done", "rejected"],
      staff_role: ["owner", "manager", "front_desk", "trainer"],
      staff_status: ["invited", "active", "inactive"],
      visitor_kind: ["enquiry", "guest"],
      visitor_status: ["new", "contacted", "converted", "lost"],
    },
  },
} as const
