import type { BillItemCategory } from "@/generated/prisma/client";

export interface SampleChargeRate {
  code: string;
  category: BillItemCategory;
  description: string;
  unitPricePaise: number;
}

export const SAMPLE_RATE_CATALOG: readonly SampleChargeRate[] = [
  {
    code: "CONSULT_OPD",
    category: "CONSULTATION",
    description: "OPD Specialist Consultation",
    unitPricePaise: 50000,
  },
  {
    code: "CONSULT_FOLLOWUP",
    category: "CONSULTATION",
    description: "IPD Daily Doctor Round",
    unitPricePaise: 60000,
  },
  {
    code: "PROC_DRESSING",
    category: "PROCEDURE",
    description: "Sterile Wound Dressing",
    unitPricePaise: 30000,
  },
  {
    code: "PROC_SUTURING",
    category: "PROCEDURE",
    description: "Minor Suturing Procedure",
    unitPricePaise: 150000,
  },
  {
    code: "LAB_CBC",
    category: "LABORATORY",
    description: "Complete Blood Count (CBC)",
    unitPricePaise: 40000,
  },
  {
    code: "LAB_GLUCOSE",
    category: "LABORATORY",
    description: "Blood Glucose (Fasting/PP)",
    unitPricePaise: 15000,
  },
  {
    code: "LAB_XRAY_CHEST",
    category: "LABORATORY",
    description: "Chest X-Ray (PA View)",
    unitPricePaise: 60000,
  },
  {
    code: "PHARM_IV_FLUIDS",
    category: "PHARMACY",
    description: "IV Fluids & Infusion Set",
    unitPricePaise: 25000,
  },
  {
    code: "PHARM_ANTIBIOTIC",
    category: "PHARMACY",
    description: "Inpatient Antibiotic Course",
    unitPricePaise: 80000,
  },
  {
    code: "OTHER_AMBULANCE",
    category: "OTHER",
    description: "Hospital Ambulance Transfer",
    unitPricePaise: 100000,
  },
];

export function getDefaultTaxRateBps(): number {
  const raw = process.env.DEFAULT_TAX_RATE_BPS;
  if (raw === undefined || raw.trim() === "") {
    return 500; // 5% sample hospital GST/service rate
  }
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 0 || parsed > 10000) {
    return 500;
  }
  return parsed;
}
