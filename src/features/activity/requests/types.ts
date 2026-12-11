// features/activity/requests/types.ts

export type RequestType = "stock_request" | "damage_report" | "demand_report" | "message";
export type RequestStatus = "pending" | "approved" | "rejected";

export interface ShopRequest {
  id: string;
  type: RequestType;
  product_id: string | null;
  product_name: string | null;
  quantity: number | null;
  message: string;
  status: RequestStatus;
  owner_reply: string | null;
  created_at: string;
  updated_at: string;
}

export interface StockProduct {
  id: string;
  name: string;
  sku: string;
}