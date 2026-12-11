// features/activity/expenses/types.ts

export type ExpenseSource = "shop" | "owner" | "loan" | "other";

export interface Expense {
  id: string;
  amount: number;
  description: string;
  payment_method: string;
  cash_amount: number;
  mpesa_amount: number;
  logged_by: string;
  logged_by_name: string;
  created_at: string;
  updated_at: string;
  expense_date?: string;
  source: ExpenseSource;
  source_label: string | null;
}