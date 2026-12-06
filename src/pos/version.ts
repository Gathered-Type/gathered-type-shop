declare const __POS_BUILD_ID__: string;
export const POS_BUILD_ID =
  typeof __POS_BUILD_ID__ === "string" ? __POS_BUILD_ID__ : "development";
