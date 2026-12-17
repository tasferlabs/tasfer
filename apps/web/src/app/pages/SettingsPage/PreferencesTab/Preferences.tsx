import { SettingsStack } from "../shared/Section";
import {
  DisplayDensity,
  LanguageSelect,
  ThemeSelect,
} from "./AppearanceSettings";
import { Feedback } from "./Feedback";

export function Preferences() {
  return (
    <SettingsStack>
      <LanguageSelect />
      <DisplayDensity />
      <ThemeSelect />
      <Feedback />
    </SettingsStack>
  );
}
