import NumberFlow from "@number-flow/react";
import { motion } from "motion/react";
import { useState } from "react";
import { Link } from "react-router-dom";
import styles from "./pricing.module.css";

type BillingCycle = "monthly" | "annually";

type PricingTier = {
  name: string;
  monthlyPrice: number | null;
  annualPrice: number | null;
  idealFor: string;
  features: readonly string[];
  cta: string;
};

const PRICING_TIERS: readonly PricingTier[] = [
  {
    name: "Startup",
    monthlyPrice: 80,
    annualPrice: 72,
    idealFor: "Early-stage brands & startups.",
    features: [
      "Up to 50 Products",
      "Basic analytics dashboard",
      "Self-serve onboarding",
      "Standard email support",
    ],
    cta: "Join",
  },
  {
    name: "Business",
    monthlyPrice: 160,
    annualPrice: 144,
    idealFor: "Growing D2C & e-commerce brands.",
    features: [
      "Up to 240 Products",
      "Advanced conversion tracking",
      "Priority email support",
      "Dedicated Slack channel",
      "Early access to new features",
    ],
    cta: "Join",
  },
  {
    name: "Custom",
    monthlyPrice: null,
    annualPrice: null,
    idealFor: "Enterprise retailers & global fashion brands.",
    features: [
      "Custom Product Catalog",
      "White-glove onboarding",
      "Custom analytics API",
      "Custom SLA & 24/7 support",
      "Dedicated Account Manager",
    ],
    cta: "Join",
  },
] as const;

const CYCLES: readonly { id: BillingCycle; label: string }[] = [
  { id: "monthly", label: "Monthly" },
  { id: "annually", label: "Annually" },
];

export default function Pricing() {
  const [billingCycle, setBillingCycle] = useState<BillingCycle>("annually");
  const annual = billingCycle === "annually";

  return (
    <main className={styles.page} id="top">
      <header className={styles.intro}>
        <h1>Simple, transparent pricing.</h1>
        <div>
          <p className="lead">
            Choose the rollout path that fits your store. Final pricing is being locked in with our
            early access partners.
          </p>
          <div className={styles.toggle} role="group" aria-label="Billing cycle">
            {CYCLES.map((cycle) => (
              <button
                key={cycle.id}
                type="button"
                aria-pressed={cycle.id === billingCycle}
                onClick={() => setBillingCycle(cycle.id)}
              >
                {cycle.id === billingCycle && (
                  <motion.i
                    layoutId="billing-cycle"
                    aria-hidden="true"
                    transition={{ type: "spring", stiffness: 480, damping: 38 }}
                  />
                )}
                <span>{cycle.label}</span>
              </button>
            ))}
          </div>
        </div>
      </header>

      <div className={styles.plans}>
        {PRICING_TIERS.map((tier) => {
          const price = annual ? tier.annualPrice : tier.monthlyPrice;

          return (
            <article className={styles.plan} key={tier.name}>
              <h2>{tier.name}</h2>
              <p className={styles.idealFor}>{tier.idealFor}</p>
              <p className={styles.price}>
                {price === null ? (
                  <strong>Custom</strong>
                ) : (
                  <>
                    <strong>
                      <NumberFlow
                        value={price}
                        locales="en-US"
                        format={{ style: "currency", currency: "USD", maximumFractionDigits: 0 }}
                      />
                    </strong>
                    <span>/mo</span>
                  </>
                )}
              </p>
              <p className={styles.billing}>
                {price === null
                  ? "Built around your rollout."
                  : annual
                    ? "Billed annually."
                    : "Billed monthly."}
              </p>
              <ul>
                {tier.features.map((feature) => (
                  <li key={feature}>{feature}</li>
                ))}
              </ul>
              <Link
                className={`button ${tier.name === "Business" ? "button--accent" : ""}`}
                to="/join"
                aria-label={`${tier.cta} on the ${tier.name} plan`}
              >
                {tier.cta}
              </Link>
            </article>
          );
        })}
      </div>

      <p className={styles.faq}>
        You may have some questions.{" "}
        <Link className="textlink" to="/faq">
          Read our FAQ
        </Link>
      </p>
    </main>
  );
}
