// features/activity/credit/types.ts

export interface CreditSaleItem {
  allocation_id: string;
  product_id: string;
  product_name: string;
  quantity: number;
  unit_price: number;
  subtotal: number;
}

export interface CreditPayment {
  id: string;
  amount: number;
  payment_method: "cash" | "mpesa";
  mpesa_ref: string | null;
  collected_by_agent_id: string | null;
  collected_by_name: string | null;
  created_at: string;
}

export interface CreditSale {
  id: string;
  amount: number;
  amount_paid: number;
  customer_name: string;
  customer_phone: string;
  seller_name: string;
  seller_agent_id: string;
  status: "pending" | "partial" | "paid" | "returned";
  items: CreditSaleItem[];
  created_at: string;
}

export interface CustomerCreditGroup {
  key: string;
  customer_name: string;
  customer_phone: string;
  sales: CreditSale[];
  totalOutstanding: number;
  totalPaid: number;
  totalAmount: number;
  hasOpen: boolean;
  latestSaleAt: number;
}

export interface TransactionReturn {
  id: string;
  original_transaction_id: string;
  product_id: string | null;
  product_name: string;
  quantity_returned: number;
  unit_price: number;
  amount_refunded: number;
  refund_cash_amount: number;       // actual cash handed back
  refund_mpesa_amount: number;      // actual M-Pesa handed back
  refund_method: string | null;     // 'cash' | 'mpesa' | 'split' | null
  reason: string;
  created_at: string;
}

/** product_id → name + attributes, used to show "Shirt · M · Blue". */
export type ProductAttrsMap = Record<string, {
  base_name: string;
  attributes: { Size?: string; Color?: string; [k: string]: string | undefined } | null;
}>;