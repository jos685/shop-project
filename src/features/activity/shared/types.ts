// features/activity/shared/types.ts
//
// NOTE: `pin` is intentionally gone. PINs are verified on the server
// (verify_shop_agent_pin) and never sent to the browser.

export interface ShopAgent {
  id: string; // shop_agents row id: this is what the server verifies against
  active: boolean;
  agent: { id: string; name: string; agent_id: string; avatar: string };
}


// I think is is where the lockout error was coming from but not sure