import { motion } from "motion/react";
import { useEffect, useId, useState } from "react";
import styles from "./faq.module.css";

const FAQS = [
  {
    question: "Does Mirra edit our live Shopify theme code?",
    answer:
      "No. Mirra is designed to use Shopify App Blocks and does not permanently alter your theme code. It is cleanly isolated.",
  },
  {
    question: "Can installing Mirra conflict with our customized storefront?",
    answer:
      "Mirra's styles and scripts are scoped to avoid conflicts with your existing theme customizations.",
  },
  {
    question:
      "Do our designers have to mail physical garment samples to a studio to be 3D-scanned?",
    answer:
      "We are designed to work with your existing digital assets and standard tech packs, minimizing the need for physical shipping.",
  },
  {
    question: "Does the 3D viewer replace our primary PDP photography carousel?",
    answer:
      'No, it sits alongside your existing imagery as an additional "Try On" button, allowing shoppers to opt-in.',
  },
  {
    question:
      "Does a shopper have to download an iOS app or grant camera permissions to test the drape?",
    answer: "No apps required. The experience is designed to run entirely in the mobile browser.",
  },
  {
    question: "How long does implementation take?",
    answer:
      "Implementation time varies based on catalog size, but typical rollouts are designed to take weeks, not months.",
  },
  {
    question: "What happens if Mirra fails to load?",
    answer:
      'Our widget is built to fail silently. If there is a network error, the "Try On" button simply won\'t appear, and your normal PDP functions perfectly.',
  },
  {
    question: "Is there a long-term contract lock-in?",
    answer:
      "We offer flexible terms. Speak with our sales team to find the right pilot structure for your brand.",
  },
] as const;

const FAQ_GROUPS = [
  {
    id: "integration",
    label: "Integration",
    questions: FAQS.slice(0, 4),
  },
  {
    id: "shopper-experience",
    label: "Shopper experience",
    questions: FAQS.slice(4, 7),
  },
  {
    id: "plans-and-terms",
    label: "Plans & terms",
    questions: FAQS.slice(7),
  },
] as const;

function AccordionItem({
  answer,
  open,
  question,
  toggle,
}: {
  answer: string;
  open: boolean;
  question: string;
  toggle: () => void;
}) {
  const id = useId();
  const buttonId = `${id}-button`;
  const panelId = `${id}-panel`;

  return (
    <article className={styles.item} data-open={open}>
      <h3>
        <button
          id={buttonId}
          type="button"
          aria-expanded={open}
          aria-controls={panelId}
          onClick={toggle}
        >
          <span>{question}</span>
          <i aria-hidden="true" />
        </button>
      </h3>
      <motion.div
        id={panelId}
        className={styles.answer}
        role="region"
        aria-labelledby={buttonId}
        aria-hidden={!open}
        initial={false}
        animate={open ? { height: "auto", opacity: 1 } : { height: 0, opacity: 0 }}
        transition={{ duration: 0.36, ease: [0.22, 1, 0.36, 1] }}
      >
        <p>{answer}</p>
      </motion.div>
    </article>
  );
}

export default function FAQ() {
  const [openQuestion, setOpenQuestion] = useState<string | null>(FAQS[0].question);
  const [activeGroup, setActiveGroup] = useState<string>(FAQ_GROUPS[0].id);

  // The index follows whichever group crosses the upper part of the screen.
  useEffect(() => {
    const visible = new Set<string>();
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach(({ isIntersecting, target }) => {
          if (isIntersecting) visible.add(target.id);
          else visible.delete(target.id);
        });
        const first = FAQ_GROUPS.find((group) => visible.has(group.id));
        if (first) setActiveGroup(first.id);
      },
      { rootMargin: "-20% 0px -40% 0px" },
    );
    FAQ_GROUPS.forEach((group) => {
      const element = document.getElementById(group.id);
      if (element) observer.observe(element);
    });
    return () => observer.disconnect();
  }, []);

  return (
    <main className={styles.page} id="top">
      <header className={styles.hero}>
        <h1>Frequently Asked Questions</h1>
        <p className="lead">
          Everything you need to know about integrating Mirra into your storefront.
        </p>
      </header>

      <div className={styles.body}>
        <aside className={styles.index}>
          <nav aria-label="FAQ sections">
            {FAQ_GROUPS.map((group) => (
              <a
                href={`#${group.id}`}
                key={group.id}
                aria-current={group.id === activeGroup ? "location" : undefined}
              >
                {group.label}
              </a>
            ))}
          </nav>
        </aside>

        <div>
          {FAQ_GROUPS.map((group) => (
            <section
              className={styles.group}
              id={group.id}
              key={group.id}
              aria-labelledby={`${group.id}-title`}
            >
              <h2 id={`${group.id}-title`}>{group.label}</h2>
              {group.questions.map((item) => (
                <AccordionItem
                  {...item}
                  key={item.question}
                  open={openQuestion === item.question}
                  toggle={() =>
                    setOpenQuestion((current) => (current === item.question ? null : item.question))
                  }
                />
              ))}
            </section>
          ))}
        </div>
      </div>
    </main>
  );
}
