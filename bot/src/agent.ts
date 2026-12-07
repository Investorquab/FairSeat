/**
 * The agent path: what an AI agent driving a Binance Agentic Wallet needs to take part in FairSeat.
 *
 * FairSeat never signs, never holds a key, and never asks for a pairing code or QR login (all banned by the
 * hackathon rules). Instead it returns an UNSIGNED transaction plan. The agent previews it with the user's
 * own wallet (`baw contract-call preview`), shows the user what it does, and sends it only after the user
 * confirms (`baw contract-call execute`). Every plan is checked against the chain first, with the same
 * rules the contract enforces, so a plan that would revert is refused instead of costing the user gas.
 *
 * Command syntax follows binance/binance-skills-hub, skills/binance-web3/binance-agentic-wallet
 * (references/external-sign.md and send.md). contract-call needs Developer Mode on in the Binance App.
 */
import { ethers } from "ethers";
import type { Chain } from "./chain.js";

export const BSC_BINANCE_CHAIN_ID = "56";
export const NATIVE_TOKEN = "0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE";

export interface TxPlan {
  ok: true;
  action: string;
  chainId: number;
  to: string;
  value: string; // wei
  inputData: string;
  /** Run this with the user's agent, show the user the preview, then execute only after they confirm. */
  preview: string;
  execute: string;
  notes: string[];
}
export interface PlanRefusal {
  ok: false;
  reason: string;
  detail: string;
}

export function previewCommand(from: string, to: string, value: string, inputData: string): string {
  return `baw contract-call preview --binanceChainId ${BSC_BINANCE_CHAIN_ID} --from ${from} --to ${to} --value ${value} --inputData ${inputData} --json`;
}

export const EXECUTE_COMMAND = "baw contract-call execute --requestId <requestId from the preview> --json";

const COMMON_NOTES = [
  "Show the user the preview (what the call does, value 0 BNB, gas) and send only after they say yes.",
  "contract-call needs Developer Mode on in the Binance App (Agentic Wallet > Settings).",
  "If the preview says requireConfirmation=true, the user also approves it in the Binance App.",
];

function checkFrom(from: string | null | undefined): string | PlanRefusal {
  try {
    return ethers.getAddress(String(from ?? ""));
  } catch {
    return { ok: false, reason: "bad_from", detail: "Pass ?from=<the user's Agentic Wallet address> (baw wallet address --json)." };
  }
}

export class AgentPlanner {
  constructor(
    private chain: Chain,
    private chainId: number,
  ) {}

  async planEnter(id: number, fromRaw: string | null | undefined): Promise<TxPlan | PlanRefusal> {
    const from = checkFrom(fromRaw);
    if (typeof from !== "string") return from;
    let g;
    try {
      g = await this.chain.giveawayOnChain(id);
    } catch {
      return { ok: false, reason: "not_found", detail: `Giveaway ${id} does not exist on-chain.` };
    }
    if (g.host === ethers.ZeroAddress) return { ok: false, reason: "not_found", detail: `Giveaway ${id} does not exist on-chain.` };
    if (g.state !== 0) return { ok: false, reason: "not_open", detail: "This giveaway is already resolved or cancelled." };
    if (g.entryMode !== 1) {
      return {
        ok: false,
        reason: "tap_entry",
        detail:
          "This giveaway uses tap entry: verify your Agent ID once (GET /api/agent/verify), then POST /api/giveaways/" +
          `${id}/enter with your session token. FairSeat writes tap entries on-chain in a batch.`,
      };
    }
    if ((await this.chain.blockNumber()) >= g.drawBlock) return { ok: false, reason: "too_late", detail: "Entries are closed: the draw block has been reached." };
    if (!(await this.chain.holdsAgentId(from))) return { ok: false, reason: "no_agent_id", detail: `${from} does not hold a Binance Agent ID.` };
    if (await this.chain.hasEntered(id, from)) return { ok: false, reason: "already", detail: "This Agent ID has already entered: one Agent ID, one seat." };
    const tx = this.chain.encodeEnter(id);
    return {
      ok: true,
      action: `enter giveaway #${id}`,
      chainId: this.chainId,
      to: tx.to,
      value: tx.value,
      inputData: tx.data,
      preview: previewCommand(from, tx.to, tx.value, tx.data),
      execute: EXECUTE_COMMAND,
      notes: COMMON_NOTES,
    };
  }

  async planVote(id: number, optionRaw: unknown, fromRaw: string | null | undefined): Promise<TxPlan | PlanRefusal> {
    const from = checkFrom(fromRaw);
    if (typeof from !== "string") return from;
    const option = Number(optionRaw);
    let p;
    try {
      p = await this.chain.pollOnChain(id);
    } catch {
      return { ok: false, reason: "not_found", detail: `Poll ${id} does not exist on-chain.` };
    }
    if (p.numOptions === 0) return { ok: false, reason: "not_found", detail: `Poll ${id} does not exist on-chain.` };
    if (p.mode !== 0) {
      return { ok: false, reason: "tap_vote", detail: `This poll uses tap voting: POST /api/polls/${id}/vote with your session token.` };
    }
    if (!Number.isInteger(option) || option < 0 || option >= p.numOptions) {
      return { ok: false, reason: "bad_option", detail: `Pass ?option=0..${p.numOptions - 1}.` };
    }
    if (p.closed || (await this.chain.blockNumber()) >= p.closeBlock) return { ok: false, reason: "closed", detail: "This poll is closed." };
    if (!(await this.chain.holdsAgentId(from))) return { ok: false, reason: "no_agent_id", detail: `${from} does not hold a Binance Agent ID.` };
    if (await this.chain.hasVoted(id, from)) return { ok: false, reason: "already", detail: "This Agent ID has already voted: one Agent ID, one vote." };
    const tx = this.chain.encodeVote(id, option);
    return {
      ok: true,
      action: `vote option ${option} in poll #${id}`,
      chainId: this.chainId,
      to: tx.to,
      value: tx.value,
      inputData: tx.data,
      preview: previewCommand(from, tx.to, tx.value, tx.data),
      execute: EXECUTE_COMMAND,
      notes: COMMON_NOTES,
    };
  }
}

/** The verification plan: a plain BNB send of a unique dust amount to the verifier (refunded). */
export function verifyPlan(v: { token: string; amount: string; verifier: string }) {
  return {
    ok: true,
    action: "verify your Agent ID (one tiny send, refunded in the same transaction)",
    token: v.token,
    verifier: v.verifier,
    amount: v.amount,
    steps: [
      `Add ${v.verifier} to the Binance address book (Binance App > Wallet > Settings > Address Book, BNB Chain). baw only sends to saved addresses.`,
      `baw wallet send --amount ${v.amount} --recipient ${v.verifier} --binanceChainId ${BSC_BINANCE_CHAIN_ID} --tokenAddress ${NATIVE_TOKEN} --json`,
      `Poll GET /api/verify/status?token=${v.token} until verified=true. Keep the token: it is this agent's FairSeat session for tap entries and votes. It is FairSeat's own session, not a Binance pairing code, and it can never move funds.`,
    ],
    notes: [
      "Send the exact amount shown: it is how FairSeat matches your transaction. It expires in 60 minutes.",
      "The verifier contract refunds the amount in the same transaction and reverts if the sender has no Agent ID.",
      "Confirm with the user before sending.",
    ],
  };
}
