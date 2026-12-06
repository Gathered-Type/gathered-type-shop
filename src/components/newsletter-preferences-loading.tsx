import brand from "@/domain/brand.json";
import type { Locale } from "@/domain/types";
import { Button } from "./ui/button";
import { SkeletonText } from "./ui/loading";

export function NewsletterPreferencesHeading({ locale }: { locale: Locale }) {
  const km = locale === "km";
  return (
    <>
      <h1>{km ? "ជម្រើសព័ត៌មានសៀវភៅតាមអ៊ីមែល" : "Book-news email preferences"}</h1>
      <p>
        {km
          ? `ជ្រើសរើសភាសាសម្រាប់ព័ត៌មានសៀវភៅពី${brand.name.km}។ ជម្រើសទាំងនេះមិនប៉ះពាល់ដល់បង្កាន់ដៃ ឬព័ត៌មានបញ្ជាទិញទេ។`
          : `Choose the languages for ${brand.name.en} book news. These preferences do not affect receipts or order updates.`}
      </p>
    </>
  );
}

export function NewsletterPreferencesSkeleton({ locale }: { locale: Locale }) {
  const km = locale === "km";
  return (
    <>
      <p>
        <strong>
          <SkeletonText>reader@example.test</SkeletonText>
        </strong>
      </p>
      <p>
        <SkeletonText>
          {km
            ? "អ្នកកំពុងជាវព័ត៌មានសៀវភៅ។"
            : "You are subscribed to shop book news."}
        </SkeletonText>
      </p>
      <fieldset>
        <legend>
          <SkeletonText>
            {km ? "ភាសាព័ត៌មានសៀវភៅ" : "Book-news languages"}
          </SkeletonText>
        </legend>
        {["ខ្មែរ · Khmer", "English · អង់គ្លេស"].map((language) => (
          <div className="check" key={language}>
            <span className="ui-skeleton" data-kind="checkbox" />
            <SkeletonText>{language}</SkeletonText>
          </div>
        ))}
        <div className="marketing-actions">
          <Button type="button">
            <SkeletonText>
              {km ? "រក្សាទុកជម្រើស" : "Save preferences"}
            </SkeletonText>
          </Button>
          <Button type="button" variant="outline">
            <SkeletonText>
              {km ? "ឈប់ទទួលព័ត៌មានសៀវភៅ" : "Unsubscribe from shop news"}
            </SkeletonText>
          </Button>
        </div>
      </fieldset>
    </>
  );
}
