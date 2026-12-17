import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  canVibrate,
  type FeedbackChoice,
  readFeedbackChoice,
  saveFeedbackChoice,
} from "@/lib/feedback";
import { Section } from "../shared/Section";
import { FeedbackSlider, useFeedbackNames } from "./FeedbackSlider";
import styles from "./FeedbackSlider.module.css";

/**
 * How the app answers small moments, such as ticking a task.
 *
 * One slider: nothing, a vibration, or one of the sounds. A device that cannot
 * vibrate has no stop for it, and vibration is not mentioned there.
 */
export function Feedback() {
  const { t } = useTranslation();
  const names = useFeedbackNames();
  const [vibrates] = useState(canVibrate);
  const [choice, setChoice] = useState(() => readFeedbackChoice(vibrates));

  const hints: Record<FeedbackChoice, string> = {
    none: t("settings.feedback.noneHint", "Tasfer stays quiet"),
    vibration: t("settings.feedback.vibrationHint", "A short buzz"),
    knock: t("settings.feedback.knockHint", "A double knock, like on wood"),
    pop: t("settings.feedback.popHint", "One soft blip"),
    chime: t("settings.feedback.chimeHint", "Two quick notes"),
    bell: t("settings.feedback.bellHint", "One small ring that fades"),
  };
  const note = t(
    "settings.feedback.hint",
    "For small moments, like ticking a task. Only on this device.",
  );

  function pick(next: FeedbackChoice) {
    setChoice(next);
    saveFeedbackChoice(next);
  }

  return (
    <Section
      title={
        vibrates
          ? t("settings.feedback.title", "Sound and vibration")
          : t("settings.feedback.soundTitle", "Sound")
      }
      description={note}
    >
      <div className={styles.stacked}>
        <div className={styles.stackedText}>
          <p className={styles.title}>{names[choice]}</p>
          <p className={styles.hint}>{hints[choice]}</p>
        </div>
        <FeedbackSlider value={choice} onChange={pick} vibrates={vibrates} />
      </div>
    </Section>
  );
}
