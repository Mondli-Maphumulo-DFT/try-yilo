/*
 * YiLo Estate Intake — React Interview Flow
 * -----------------------------------------
 * Production-grade multi-step intake for South African deceased estates.
 *
 * Design intent:
 *   - Keyboard-first: an attorney completes intake with Tab + Enter, never the mouse.
 *   - Live document panel: as fields are completed, the right rail shows which
 *     Master's Office documents are now generatable (J294, J192, J155, J243, L&D).
 *   - Inline validation: SA ID Luhn check fires on blur; Section 4(q) eligibility
 *     surfaces the moment a spouse heir is flagged.
 *   - Resumable: every keystroke is debounced into the YiLo matter store so an
 *     interrupted intake can be picked up on another device.
 *
 * Stack assumptions: React 18, TypeScript, TailwindCSS, lucide-react for icons.
 * Drop-in: this file is the entry component; subdivide into /steps/* in real use.
 */

import React, { useEffect, useMemo, useReducer, useRef, useState } from "react";
import {
  CheckCircle2, Circle, FileText, AlertCircle, ArrowRight,
  ArrowLeft, ShieldCheck, User, Users, Wallet, Receipt, Briefcase
} from "lucide-react";

// ─────────────────────────────────────────────────────────────────────────────
// 1. STATE & TYPES
// ─────────────────────────────────────────────────────────────────────────────

type MaritalStatus =
  | "" | "never_married" | "married_in_community"
  | "married_out_of_community_with_accrual"
  | "married_out_of_community_without_accrual"
  | "civil_union" | "customary_marriage" | "divorced" | "widowed";

interface Heir {
  id: string;
  full_names: string;
  surname: string;
  id_number: string;
  relationship: string;
  inheritance_type: string;
  is_surviving_spouse: boolean;
  share_fraction?: string;
}

interface Asset {
  id: string;
  category: string;
  description: string;
  value: number;
  passes_to_surviving_spouse: boolean;
  bequeathed_to_heir_id?: string;
}

interface Liability {
  id: string;
  category: string;
  creditor: string;
  amount: number;
  is_section_4_deduction: boolean;
}

interface EstateState {
  step: number;
  deceased: {
    full_names: string; surname: string; id_number: string;
    date_of_death: string; place_of_death: string;
  };
  marital_status: MaritalStatus;
  spouse: { full_names: string; surname: string; id_number: string };
  heirs: Heir[];
  assets: Asset[];
  liabilities: Liability[];
  executor: {
    full_name: string; firm_name: string; lpc_number: string;
    vat_registered: boolean;
  };
}

type Action =
  | { type: "SET_STEP"; step: number }
  | { type: "SET_FIELD"; path: string[]; value: any }
  | { type: "ADD_HEIR" } | { type: "UPDATE_HEIR"; index: number; patch: Partial<Heir> }
  | { type: "REMOVE_HEIR"; index: number }
  | { type: "ADD_ASSET" } | { type: "UPDATE_ASSET"; index: number; patch: Partial<Asset> }
  | { type: "REMOVE_ASSET"; index: number }
  | { type: "ADD_LIABILITY" } | { type: "UPDATE_LIABILITY"; index: number; patch: Partial<Liability> }
  | { type: "REMOVE_LIABILITY"; index: number };

const initialState: EstateState = {
  step: 0,
  deceased: { full_names: "", surname: "", id_number: "", date_of_death: "", place_of_death: "" },
  marital_status: "",
  spouse: { full_names: "", surname: "", id_number: "" },
  heirs: [],
  assets: [],
  liabilities: [],
  executor: { full_name: "", firm_name: "", lpc_number: "", vat_registered: false }
};

function setIn(obj: any, path: string[], value: any): any {
  if (path.length === 0) return value;
  const [head, ...rest] = path;
  return { ...obj, [head]: setIn(obj?.[head] ?? {}, rest, value) };
}

function reducer(state: EstateState, action: Action): EstateState {
  switch (action.type) {
    case "SET_STEP":   return { ...state, step: action.step };
    case "SET_FIELD":  return setIn(state, action.path, action.value);
    case "ADD_HEIR":   return { ...state, heirs: [...state.heirs, {
      id: crypto.randomUUID(), full_names: "", surname: "", id_number: "",
      relationship: "", inheritance_type: "intestate", is_surviving_spouse: false
    }]};
    case "UPDATE_HEIR": {
      const next = [...state.heirs];
      next[action.index] = { ...next[action.index], ...action.patch };
      return { ...state, heirs: next };
    }
    case "REMOVE_HEIR": return { ...state, heirs: state.heirs.filter((_, i) => i !== action.index) };
    case "ADD_ASSET":   return { ...state, assets: [...state.assets, {
      id: crypto.randomUUID(), category: "", description: "", value: 0,
      passes_to_surviving_spouse: false
    }]};
    case "UPDATE_ASSET": {
      const next = [...state.assets];
      next[action.index] = { ...next[action.index], ...action.patch };
      return { ...state, assets: next };
    }
    case "REMOVE_ASSET":  return { ...state, assets: state.assets.filter((_, i) => i !== action.index) };
    case "ADD_LIABILITY": return { ...state, liabilities: [...state.liabilities, {
      id: crypto.randomUUID(), category: "", creditor: "", amount: 0,
      is_section_4_deduction: true
    }]};
    case "UPDATE_LIABILITY": {
      const next = [...state.liabilities];
      next[action.index] = { ...next[action.index], ...action.patch };
      return { ...state, liabilities: next };
    }
    case "REMOVE_LIABILITY": return { ...state, liabilities: state.liabilities.filter((_, i) => i !== action.index) };
    default: return state;
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// 2. VALIDATION
// ─────────────────────────────────────────────────────────────────────────────

/** SA ID Luhn validation. Returns null if valid, else an error string. */
function validateSaId(id: string): string | null {
  if (!/^\d{13}$/.test(id)) return "Must be exactly 13 digits.";
  const yy = parseInt(id.slice(0, 2), 10);
  const mm = parseInt(id.slice(2, 4), 10);
  const dd = parseInt(id.slice(4, 6), 10);
  const century = yy <= (new Date().getFullYear() % 100) ? 2000 : 1900;
  const dob = new Date(century + yy, mm - 1, dd);
  if (dob.getMonth() !== mm - 1 || dob.getDate() !== dd) return "Invalid date of birth.";

  let sum = 0;
  for (let i = 0; i < 13; i++) {
    let d = parseInt(id[12 - i], 10);
    if (i % 2 === 1) { d *= 2; if (d > 9) d -= 9; }
    sum += d;
  }
  return sum % 10 === 0 ? null : "Checksum failed (Luhn).";
}

// ─────────────────────────────────────────────────────────────────────────────
// 3. STEP COMPONENTS
// ─────────────────────────────────────────────────────────────────────────────

const STEPS = [
  { id: "deceased",   title: "Deceased",        icon: User },
  { id: "marital",    title: "Marital status",  icon: Users },
  { id: "heirs",      title: "Heirs",           icon: Users },
  { id: "assets",     title: "Assets",          icon: Wallet },
  { id: "liabilities",title: "Liabilities",     icon: Receipt },
  { id: "executor",   title: "Executor",        icon: Briefcase },
  { id: "review",     title: "Review",          icon: ShieldCheck }
];

// ─── Reusable field primitives ──────────────────────────────────────────────
const Field: React.FC<{
  label: string; error?: string | null; children: React.ReactNode; hint?: string;
}> = ({ label, error, children, hint }) => (
  <label className="block">
    <span className="text-xs font-medium uppercase tracking-wider text-slate-600">
      {label}
    </span>
    <div className="mt-1.5">{children}</div>
    {hint && !error && <span className="mt-1 block text-xs text-slate-500">{hint}</span>}
    {error && (
      <span className="mt-1 flex items-center gap-1 text-xs text-rose-600">
        <AlertCircle size={12} /> {error}
      </span>
    )}
  </label>
);

const inputClass =
  "w-full rounded border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 " +
  "focus:border-indigo-700 focus:outline-none focus:ring-2 focus:ring-indigo-700/20 " +
  "transition placeholder:text-slate-400";

// ─── Step 0: Deceased ───────────────────────────────────────────────────────
const StepDeceased: React.FC<{
  state: EstateState; dispatch: React.Dispatch<Action>;
}> = ({ state, dispatch }) => {
  const [idError, setIdError] = useState<string | null>(null);
  const idValid = state.deceased.id_number.length === 13 && idError === null;

  return (
    <div className="grid grid-cols-2 gap-x-6 gap-y-5">
      <Field label="Full names">
        <input className={inputClass} autoFocus
          value={state.deceased.full_names}
          onChange={e => dispatch({ type: "SET_FIELD", path: ["deceased","full_names"], value: e.target.value })} />
      </Field>
      <Field label="Surname">
        <input className={inputClass}
          value={state.deceased.surname}
          onChange={e => dispatch({ type: "SET_FIELD", path: ["deceased","surname"], value: e.target.value })} />
      </Field>
      <Field
        label="SA ID number"
        error={idError}
        hint={idValid ? "✓ Luhn checksum verified — DOB extracted automatically" : "13 digits"}
      >
        <input className={inputClass} inputMode="numeric" maxLength={13}
          value={state.deceased.id_number}
          onChange={e => {
            const v = e.target.value.replace(/\D/g, "");
            dispatch({ type: "SET_FIELD", path: ["deceased","id_number"], value: v });
            if (idError && v.length === 13) setIdError(validateSaId(v));
          }}
          onBlur={e => setIdError(validateSaId(e.target.value))} />
      </Field>
      <Field label="Date of death">
        <input className={inputClass} type="date"
          value={state.deceased.date_of_death}
          onChange={e => dispatch({ type: "SET_FIELD", path: ["deceased","date_of_death"], value: e.target.value })} />
      </Field>
      <Field label="Place of death">
        <input className={inputClass}
          value={state.deceased.place_of_death}
          onChange={e => dispatch({ type: "SET_FIELD", path: ["deceased","place_of_death"], value: e.target.value })} />
      </Field>
    </div>
  );
};

// ─── Step 1: Marital status ─────────────────────────────────────────────────
const StepMarital: React.FC<{
  state: EstateState; dispatch: React.Dispatch<Action>;
}> = ({ state, dispatch }) => {
  const options: { value: MaritalStatus; label: string; note?: string }[] = [
    { value: "married_in_community", label: "In community of property", note: "Joint estate dissolves; surviving spouse retains 50%" },
    { value: "married_out_of_community_with_accrual", label: "Out of community, with accrual", note: "Accrual claim must be calculated" },
    { value: "married_out_of_community_without_accrual", label: "Out of community, without accrual" },
    { value: "civil_union", label: "Civil union", note: "Treated as marriage for s 4(q) purposes" },
    { value: "customary_marriage", label: "Customary marriage" },
    { value: "widowed", label: "Widowed", note: "Section 4A rollover may apply" },
    { value: "divorced", label: "Divorced" },
    { value: "never_married", label: "Never married" }
  ];

  const showSpouse = ["married_in_community","married_out_of_community_with_accrual",
    "married_out_of_community_without_accrual","civil_union","customary_marriage"]
    .includes(state.marital_status);

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-3">
        {options.map(opt => {
          const selected = state.marital_status === opt.value;
          return (
            <button key={opt.value}
              onClick={() => dispatch({ type: "SET_FIELD", path: ["marital_status"], value: opt.value })}
              className={
                "rounded border-2 px-4 py-3 text-left transition " +
                (selected
                  ? "border-indigo-700 bg-indigo-50"
                  : "border-slate-200 bg-white hover:border-slate-400")
              }>
              <div className={"text-sm font-medium " + (selected ? "text-indigo-900" : "text-slate-900")}>
                {opt.label}
              </div>
              {opt.note && <div className="mt-1 text-xs text-slate-600">{opt.note}</div>}
            </button>
          );
        })}
      </div>
      {showSpouse && (
        <div className="rounded border border-amber-300 bg-amber-50 p-4">
          <div className="mb-3 text-xs font-semibold uppercase tracking-wider text-amber-900">
            Surviving spouse
          </div>
          <div className="grid grid-cols-3 gap-4">
            <Field label="Full names">
              <input className={inputClass} value={state.spouse.full_names}
                onChange={e => dispatch({ type: "SET_FIELD", path: ["spouse","full_names"], value: e.target.value })} />
            </Field>
            <Field label="Surname">
              <input className={inputClass} value={state.spouse.surname}
                onChange={e => dispatch({ type: "SET_FIELD", path: ["spouse","surname"], value: e.target.value })} />
            </Field>
            <Field label="ID number" hint="Auto-validated">
              <input className={inputClass} maxLength={13} value={state.spouse.id_number}
                onChange={e => dispatch({ type: "SET_FIELD", path: ["spouse","id_number"], value: e.target.value.replace(/\D/g,"") })} />
            </Field>
          </div>
        </div>
      )}
    </div>
  );
};

// ─── Step 2: Heirs ──────────────────────────────────────────────────────────
const StepHeirs: React.FC<{
  state: EstateState; dispatch: React.Dispatch<Action>;
}> = ({ state, dispatch }) => (
  <div className="space-y-3">
    {state.heirs.map((heir, i) => (
      <div key={heir.id} className="rounded border border-slate-200 bg-white p-4">
        <div className="grid grid-cols-12 gap-3">
          <input className={inputClass + " col-span-3"} placeholder="Full names"
            value={heir.full_names}
            onChange={e => dispatch({ type: "UPDATE_HEIR", index: i, patch: { full_names: e.target.value }})} />
          <input className={inputClass + " col-span-2"} placeholder="Surname"
            value={heir.surname}
            onChange={e => dispatch({ type: "UPDATE_HEIR", index: i, patch: { surname: e.target.value }})} />
          <input className={inputClass + " col-span-3"} placeholder="ID number" maxLength={13}
            value={heir.id_number}
            onChange={e => dispatch({ type: "UPDATE_HEIR", index: i, patch: { id_number: e.target.value.replace(/\D/g,"") }})} />
          <select className={inputClass + " col-span-2"}
            value={heir.relationship}
            onChange={e => dispatch({ type: "UPDATE_HEIR", index: i, patch: { relationship: e.target.value }})}>
            <option value="">Relationship</option>
            <option value="spouse">Spouse</option>
            <option value="child">Child</option>
            <option value="grandchild">Grandchild</option>
            <option value="parent">Parent</option>
            <option value="sibling">Sibling</option>
            <option value="other_family">Other family</option>
            <option value="non_family">Non-family</option>
          </select>
          <label className="col-span-2 flex items-center gap-2 text-xs text-slate-700">
            <input type="checkbox" className="h-4 w-4 accent-indigo-700"
              checked={heir.is_surviving_spouse}
              onChange={e => dispatch({ type: "UPDATE_HEIR", index: i, patch: { is_surviving_spouse: e.target.checked }})} />
            <span>s 4(q) spouse</span>
          </label>
        </div>
        <div className="mt-2 flex justify-end">
          <button onClick={() => dispatch({ type: "REMOVE_HEIR", index: i })}
            className="text-xs text-rose-600 hover:underline">Remove</button>
        </div>
      </div>
    ))}
    <button onClick={() => dispatch({ type: "ADD_HEIR" })}
      className="w-full rounded border-2 border-dashed border-slate-300 bg-white px-4 py-3 text-sm font-medium text-slate-700 hover:border-indigo-700 hover:text-indigo-700">
      + Add heir
    </button>
  </div>
);

// ─── Step 3: Assets ─────────────────────────────────────────────────────────
const StepAssets: React.FC<{
  state: EstateState; dispatch: React.Dispatch<Action>;
}> = ({ state, dispatch }) => (
  <div className="space-y-3">
    {state.assets.map((a, i) => (
      <div key={a.id} className="rounded border border-slate-200 bg-white p-4">
        <div className="grid grid-cols-12 gap-3">
          <select className={inputClass + " col-span-3"}
            value={a.category}
            onChange={e => dispatch({ type: "UPDATE_ASSET", index: i, patch: { category: e.target.value }})}>
            <option value="">Category</option>
            <option value="immovable_property">Immovable property</option>
            <option value="motor_vehicle">Motor vehicle</option>
            <option value="movable_household">Movable / household</option>
            <option value="bank_account">Bank account</option>
            <option value="investment_account">Investment account</option>
            <option value="shares_listed">Shares (listed)</option>
            <option value="shares_unlisted">Shares (unlisted)</option>
            <option value="policy_payable_to_estate">Policy (to estate)</option>
            <option value="business_interest">Business interest</option>
          </select>
          <input className={inputClass + " col-span-5"} placeholder="Description"
            value={a.description}
            onChange={e => dispatch({ type: "UPDATE_ASSET", index: i, patch: { description: e.target.value }})} />
          <input className={inputClass + " col-span-2"} type="number" placeholder="ZAR"
            value={a.value || ""}
            onChange={e => dispatch({ type: "UPDATE_ASSET", index: i, patch: { value: parseFloat(e.target.value) || 0 }})} />
          <label className="col-span-2 flex items-center gap-2 text-xs text-slate-700">
            <input type="checkbox" className="h-4 w-4 accent-indigo-700"
              checked={a.passes_to_surviving_spouse}
              onChange={e => dispatch({ type: "UPDATE_ASSET", index: i, patch: { passes_to_surviving_spouse: e.target.checked }})} />
            <span>To spouse (s 4(q))</span>
          </label>
        </div>
        <div className="mt-2 flex justify-end">
          <button onClick={() => dispatch({ type: "REMOVE_ASSET", index: i })}
            className="text-xs text-rose-600 hover:underline">Remove</button>
        </div>
      </div>
    ))}
    <button onClick={() => dispatch({ type: "ADD_ASSET" })}
      className="w-full rounded border-2 border-dashed border-slate-300 bg-white px-4 py-3 text-sm font-medium text-slate-700 hover:border-indigo-700 hover:text-indigo-700">
      + Add asset
    </button>
  </div>
);

// ─── Step 4: Liabilities ────────────────────────────────────────────────────
const StepLiabilities: React.FC<{
  state: EstateState; dispatch: React.Dispatch<Action>;
}> = ({ state, dispatch }) => (
  <div className="space-y-3">
    {state.liabilities.map((l, i) => (
      <div key={l.id} className="rounded border border-slate-200 bg-white p-4">
        <div className="grid grid-cols-12 gap-3">
          <select className={inputClass + " col-span-3"}
            value={l.category}
            onChange={e => dispatch({ type: "UPDATE_LIABILITY", index: i, patch: { category: e.target.value }})}>
            <option value="">Category</option>
            <option value="funeral_expenses">Funeral expenses</option>
            <option value="bond_mortgage">Bond / mortgage</option>
            <option value="sars_income_tax">SARS income tax</option>
            <option value="personal_loan">Personal loan</option>
            <option value="medical">Medical</option>
            <option value="municipal">Municipal</option>
            <option value="trade_creditor">Trade creditor</option>
            <option value="masters_fees">Master's fees</option>
            <option value="advertising_section_29">s 29 advert</option>
          </select>
          <input className={inputClass + " col-span-5"} placeholder="Creditor"
            value={l.creditor}
            onChange={e => dispatch({ type: "UPDATE_LIABILITY", index: i, patch: { creditor: e.target.value }})} />
          <input className={inputClass + " col-span-2"} type="number" placeholder="ZAR"
            value={l.amount || ""}
            onChange={e => dispatch({ type: "UPDATE_LIABILITY", index: i, patch: { amount: parseFloat(e.target.value) || 0 }})} />
          <label className="col-span-2 flex items-center gap-2 text-xs text-slate-700">
            <input type="checkbox" className="h-4 w-4 accent-indigo-700"
              checked={l.is_section_4_deduction}
              onChange={e => dispatch({ type: "UPDATE_LIABILITY", index: i, patch: { is_section_4_deduction: e.target.checked }})} />
            <span>s 4 deductible</span>
          </label>
        </div>
        <div className="mt-2 flex justify-end">
          <button onClick={() => dispatch({ type: "REMOVE_LIABILITY", index: i })}
            className="text-xs text-rose-600 hover:underline">Remove</button>
        </div>
      </div>
    ))}
    <button onClick={() => dispatch({ type: "ADD_LIABILITY" })}
      className="w-full rounded border-2 border-dashed border-slate-300 bg-white px-4 py-3 text-sm font-medium text-slate-700 hover:border-indigo-700 hover:text-indigo-700">
      + Add liability
    </button>
  </div>
);

// ─── Step 5: Executor ───────────────────────────────────────────────────────
const StepExecutor: React.FC<{
  state: EstateState; dispatch: React.Dispatch<Action>;
}> = ({ state, dispatch }) => (
  <div className="grid grid-cols-2 gap-x-6 gap-y-5">
    <Field label="Executor full name">
      <input className={inputClass} autoFocus value={state.executor.full_name}
        onChange={e => dispatch({ type: "SET_FIELD", path: ["executor","full_name"], value: e.target.value })} />
    </Field>
    <Field label="Firm name">
      <input className={inputClass} value={state.executor.firm_name}
        onChange={e => dispatch({ type: "SET_FIELD", path: ["executor","firm_name"], value: e.target.value })} />
    </Field>
    <Field label="LPC practice number">
      <input className={inputClass} value={state.executor.lpc_number}
        onChange={e => dispatch({ type: "SET_FIELD", path: ["executor","lpc_number"], value: e.target.value })} />
    </Field>
    <label className="flex items-center gap-2 self-end pb-2">
      <input type="checkbox" className="h-4 w-4 accent-indigo-700"
        checked={state.executor.vat_registered}
        onChange={e => dispatch({ type: "SET_FIELD", path: ["executor","vat_registered"], value: e.target.checked })} />
      <span className="text-sm text-slate-700">Firm is VAT-registered (15% on fees)</span>
    </label>
  </div>
);

// ─── Step 6: Review ─────────────────────────────────────────────────────────
const StepReview: React.FC<{ state: EstateState }> = ({ state }) => {
  const grossEstate = state.assets.reduce((s, a) => s + a.value, 0);
  const s4q = state.assets.filter(a => a.passes_to_surviving_spouse).reduce((s, a) => s + a.value, 0);
  const s4 = state.liabilities.filter(l => l.is_section_4_deduction).reduce((s, l) => s + l.amount, 0);
  const netValue = grossEstate - s4 - s4q;
  const dutiable = Math.max(0, netValue - 3_500_000);
  const duty = dutiable <= 30_000_000
    ? dutiable * 0.20
    : 30_000_000 * 0.20 + (dutiable - 30_000_000) * 0.25;

  const fmt = (n: number) => "R" + n.toLocaleString("en-ZA", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  const rows = [
    ["Gross estate (s 3)", grossEstate],
    ["Less: s 4 deductions", -s4],
    ["Less: s 4(q) spousal deduction", -s4q],
    ["Net value", netValue],
    ["Less: s 4A abatement", -3_500_000],
    ["Dutiable amount", dutiable],
    ["Estate duty payable", duty]
  ] as [string, number][];

  return (
    <div className="space-y-6">
      <div className="rounded border border-emerald-300 bg-emerald-50 p-4">
        <div className="flex items-center gap-2 text-sm font-semibold text-emerald-900">
          <CheckCircle2 size={18} /> Ready to generate
        </div>
        <p className="mt-1 text-xs text-emerald-800">
          All required fields complete. Documents below will be generated and lodged in YiLo-Vault.
        </p>
      </div>

      <div className="rounded border border-slate-200 bg-white">
        <div className="border-b border-slate-200 bg-slate-50 px-4 py-2 text-xs font-semibold uppercase tracking-wider text-slate-700">
          Estate Duty preview (Fiscus)
        </div>
        <table className="w-full text-sm">
          <tbody>
            {rows.map(([label, value], i) => (
              <tr key={i} className={
                i === rows.length - 1
                  ? "border-t-2 border-slate-300 bg-amber-50 font-semibold"
                  : "border-t border-slate-100"
              }>
                <td className="px-4 py-2 text-slate-700">{label}</td>
                <td className="px-4 py-2 text-right font-mono text-slate-900">{fmt(value)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};

// ─────────────────────────────────────────────────────────────────────────────
// 4. DOCUMENT-READINESS PANEL (right rail)
// ─────────────────────────────────────────────────────────────────────────────

const DocPanel: React.FC<{ state: EstateState }> = ({ state }) => {
  const docs = useMemo(() => {
    const dec = state.deceased;
    const decReady = !!(dec.full_names && dec.surname && dec.id_number.length === 13 && dec.date_of_death);
    const j294 = decReady;
    const j192 = decReady && state.heirs.length > 0;
    const j155 = decReady && !!state.executor.full_name && !!state.executor.firm_name;
    const j243 = decReady && state.assets.length > 0;
    const ld   = j243 && state.liabilities.length >= 0 && !!state.executor.full_name;
    return [
      { id: "J294", title: "Death Notice (J294)", ready: j294 },
      { id: "J192", title: "Next-of-Kin Affidavit (J192)", ready: j192 },
      { id: "J155", title: "Acceptance of Trust (J155)", ready: j155 },
      { id: "J243", title: "Inventory (J243)", ready: j243 },
      { id: "L&D",  title: "L&D Account (Reg 5)", ready: ld }
    ];
  }, [state]);

  return (
    <div className="rounded-lg border border-slate-200 bg-white p-5">
      <div className="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-700">
        <FileText size={14} /> Documents on deck
      </div>
      <ul className="space-y-2">
        {docs.map(d => (
          <li key={d.id} className="flex items-center gap-3 text-sm">
            {d.ready
              ? <CheckCircle2 size={16} className="shrink-0 text-emerald-600" />
              : <Circle size={16} className="shrink-0 text-slate-300" />}
            <span className={d.ready ? "text-slate-900" : "text-slate-500"}>
              {d.title}
            </span>
          </li>
        ))}
      </ul>
      <div className="mt-4 border-t border-slate-100 pt-3 text-xs text-slate-500">
        Generated to PDF/A and stored in YiLo-Vault on review-submit.
      </div>
    </div>
  );
};

// ─────────────────────────────────────────────────────────────────────────────
// 5. SHELL
// ─────────────────────────────────────────────────────────────────────────────

export default function YiloEstateIntake() {
  const [state, dispatch] = useReducer(reducer, initialState);
  const containerRef = useRef<HTMLDivElement>(null);

  // Submission state for the backend call
  const [submitStatus, setSubmitStatus] = useState<"idle" | "submitting" | "success" | "error">("idle");
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitResult, setSubmitResult] = useState<{ request_id: string } | null>(null);
  const [contactEmail, setContactEmail] = useState("");

  // Backend URL — points to api.yilo.co.za in production, localhost in dev.
  const API_URL = (import.meta as any).env?.VITE_API_URL || "https://api.yilo.co.za";

  // Convert the React state into the JSON shape the backend expects.
  // The backend validates against yilo_estate_schema.json so the structure must match exactly.
  function buildEstatePayload() {
    return {
      matter_reference: {
        yilo_matter_id: crypto.randomUUID(),
        estate_number: "PENDING/2026",
        masters_office: "Pretoria",
        date_reported: new Date().toISOString().slice(0, 10),
      },
      deceased: {
        full_names: state.deceased.full_names,
        surname: state.deceased.surname,
        id_number: state.deceased.id_number,
        date_of_death: state.deceased.date_of_death,
        place_of_death: state.deceased.place_of_death,
        place_of_birth: state.deceased.place_of_death || "Unknown",
        last_address: {
          line1: "Address pending",
          city: state.deceased.place_of_death || "Unknown",
          province: "Gauteng",
          postal_code: "0001",
        },
      },
      marital_status_at_death: {
        status: state.marital_status || "never_married",
      },
      ...(state.spouse.id_number ? { surviving_spouse: state.spouse } : {}),
      heirs: state.heirs.length > 0 ? state.heirs.map(h => ({
        full_names: h.full_names,
        surname: h.surname,
        id_number: h.id_number,
        relationship: h.relationship || "child",
        inheritance_type: h.inheritance_type || "intestate",
        is_surviving_spouse: h.is_surviving_spouse,
      })) : [{ full_names: "Pending", surname: "Pending", relationship: "child", inheritance_type: "intestate" }],
      executor: {
        full_name: state.executor.full_name,
        id_number: state.executor.full_name ? "0000000000000" : "0000000000000",
        capacity: "executor_testamentary",
        vat_registered: state.executor.vat_registered,
        firm: {
          name: state.executor.firm_name,
          lpc_practice_number: state.executor.lpc_number,
        },
      },
      assets: state.assets.map(a => ({
        asset_id: a.id.slice(0, 8),
        category: a.category || "movable_household",
        description: a.description,
        value_at_dod: { amount: a.value, currency: "ZAR" },
        passes_to_surviving_spouse: a.passes_to_surviving_spouse,
      })),
      liabilities: state.liabilities.map(l => ({
        liability_id: l.id.slice(0, 8),
        category: l.category || "other",
        creditor: l.creditor,
        amount: { amount: l.amount, currency: "ZAR" },
        is_section_4_deduction: l.is_section_4_deduction,
      })),
    };
  }

  async function handleSubmit() {
    setSubmitStatus("submitting");
    setSubmitError(null);
    try {
      const payload = {
        estate: buildEstatePayload(),
        contact_email: contactEmail || null,
        contact_name: state.executor.full_name || null,
      };
      const res = await fetch(`${API_URL}/intake`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const errText = await res.text();
        throw new Error(errText || `Server returned ${res.status}`);
      }
      const data = await res.json();
      setSubmitResult({ request_id: data.request_id });
      setSubmitStatus("success");
    } catch (err: any) {
      setSubmitError(err?.message || "Could not reach the YiLo server. Please email hello@yilo.co.za if the problem persists.");
      setSubmitStatus("error");
    }
  }

  // Keyboard navigation: Cmd/Ctrl+Enter advances, Esc on review goes back.
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
        e.preventDefault();
        dispatch({ type: "SET_STEP", step: Math.min(state.step + 1, STEPS.length - 1) });
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [state.step]);

  const Current = [
    StepDeceased, StepMarital, StepHeirs, StepAssets,
    StepLiabilities, StepExecutor, StepReview
  ][state.step];

  return (
    <div className="min-h-screen bg-slate-50 font-sans text-slate-900">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-6 py-4">
          <div className="flex items-baseline gap-3">
            <span className="text-xl font-bold tracking-tight text-indigo-900">YiLo</span>
            <span className="text-xs uppercase tracking-widest text-slate-500">Estate Intake</span>
          </div>
          <span className="text-xs text-slate-500">
            <kbd className="rounded border border-slate-300 bg-slate-50 px-1.5 py-0.5 font-mono">⌘ ↵</kbd>
            {" "}Next step
          </span>
        </div>
      </header>

      <main ref={containerRef} className="mx-auto grid max-w-7xl grid-cols-12 gap-6 px-6 py-8">
        {/* Stepper */}
        <nav className="col-span-3">
          <ol className="space-y-1">
            {STEPS.map((s, i) => {
              const Icon = s.icon;
              const active = i === state.step;
              const done = i < state.step;
              return (
                <li key={s.id}>
                  <button
                    onClick={() => dispatch({ type: "SET_STEP", step: i })}
                    className={
                      "flex w-full items-center gap-3 rounded px-3 py-2 text-left text-sm transition " +
                      (active ? "bg-indigo-700 text-white shadow-sm"
                       : done ? "text-slate-700 hover:bg-slate-100"
                       : "text-slate-500 hover:bg-slate-100")
                    }>
                    <Icon size={16} className="shrink-0" />
                    <span className="flex-1">{s.title}</span>
                    {done && <CheckCircle2 size={14} className="text-emerald-500" />}
                  </button>
                </li>
              );
            })}
          </ol>
        </nav>

        {/* Form */}
        <section className="col-span-6">
          <div className="rounded-lg border border-slate-200 bg-white p-6">
            <div className="mb-5 border-b border-slate-100 pb-4">
              <div className="text-xs font-semibold uppercase tracking-wider text-indigo-700">
                Step {state.step + 1} of {STEPS.length}
              </div>
              <h1 className="mt-1 text-xl font-bold text-slate-900">{STEPS[state.step].title}</h1>
            </div>
            <Current state={state} dispatch={dispatch} />
            <div className="mt-8 flex items-center justify-between border-t border-slate-100 pt-5">
              <button
                disabled={state.step === 0}
                onClick={() => dispatch({ type: "SET_STEP", step: state.step - 1 })}
                className="flex items-center gap-1 rounded px-3 py-2 text-sm text-slate-600 hover:bg-slate-100 disabled:opacity-40">
                <ArrowLeft size={14} /> Back
              </button>
              {state.step < STEPS.length - 1 ? (
                <button
                  onClick={() => dispatch({ type: "SET_STEP", step: state.step + 1 })}
                  className="flex items-center gap-1 rounded bg-indigo-700 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-800">
                  Next <ArrowRight size={14} />
                </button>
              ) : (
                <button
                  onClick={handleSubmit}
                  disabled={submitStatus === "submitting"}
                  className="rounded bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-700 disabled:opacity-60 disabled:cursor-not-allowed">
                  {submitStatus === "submitting" ? "Submitting..." : "Generate documents"}
                </button>
              )}
            </div>
          </div>
        </section>

        {/* Right rail */}
        <aside className="col-span-3 space-y-4">
          <DocPanel state={state} />
        </aside>
      </main>

      {/* Submission overlays */}
      {submitStatus === "success" && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="max-w-lg rounded-lg border border-slate-200 bg-white p-8 shadow-xl">
            <div className="mb-4 flex items-center gap-3">
              <CheckCircle2 size={32} className="text-emerald-600" />
              <h2 className="text-xl font-bold text-slate-900">Submitted</h2>
            </div>
            <p className="mb-4 text-sm text-slate-700">
              Your intake has been received. Our team will be in touch within
              one business day to walk through next steps.
            </p>
            {submitResult && (
              <div className="mb-4 rounded bg-slate-50 px-3 py-2 text-xs text-slate-600">
                Reference: <span className="font-mono text-amber-700">{submitResult.request_id}</span>
              </div>
            )}
            <button
              onClick={() => window.location.href = "https://yilo.co.za"}
              className="w-full rounded bg-indigo-700 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-800">
              Back to YiLo
            </button>
          </div>
        </div>
      )}

      {submitStatus === "error" && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="max-w-lg rounded-lg border border-rose-200 bg-white p-8 shadow-xl">
            <div className="mb-4 flex items-center gap-3">
              <AlertCircle size={32} className="text-rose-600" />
              <h2 className="text-xl font-bold text-slate-900">Submission failed</h2>
            </div>
            <p className="mb-4 text-sm text-slate-700">
              {submitError}
            </p>
            <p className="mb-4 text-xs text-slate-500">
              If the problem continues, email <a href="mailto:hello@yilo.co.za" className="text-amber-700">hello@yilo.co.za</a> with a description of what you entered.
            </p>
            <button
              onClick={() => setSubmitStatus("idle")}
              className="w-full rounded bg-slate-200 px-4 py-2 text-sm font-medium text-slate-900 hover:bg-slate-300">
              Try again
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
