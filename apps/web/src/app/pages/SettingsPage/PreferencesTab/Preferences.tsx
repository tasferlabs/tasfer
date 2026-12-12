import { SettingsStack } from "../shared/Section";
import {
  DisplayDensity,
  LanguageSelect,
  ThemeSelect,
} from "./AppearanceSettings";

export function Preferences() {
  return (
    <SettingsStack>
      <LanguageSelect />
      <DisplayDensity />
      <ThemeSelect />
    </SettingsStack>
  );
}
