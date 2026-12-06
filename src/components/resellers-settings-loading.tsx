import { Button } from "./ui/button";
import { SkeletonText } from "./ui/loading";

export const resellerReadingHelp =
  "When enabled, uploaded sales sheets and payment slips go to an external AI service through OpenRouter for transcription using the server’s OpenRouter key. Spreadsheets and manual entry work without it.";

export function ResellerSettingsSkeleton() {
  return (
    <div className="staff-card">
      <label className="radio">
        <span className="ui-skeleton" data-kind="checkbox" />
        <SkeletonText>Read photos and PDFs</SkeletonText>
      </label>
      <p className="settings-note">
        <SkeletonText>{resellerReadingHelp}</SkeletonText>
      </p>
      <Button type="button" variant="default">
        <SkeletonText>Save settings</SkeletonText>
      </Button>
    </div>
  );
}
