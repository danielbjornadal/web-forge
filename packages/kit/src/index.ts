/**
 * Primitives for built-in and custom sections. Everything here is pure and
 * synchronous: it reads the render context and props, and renders the same
 * markup for the same input.
 */
export {
  CALC_EMPTY,
  type CalcOutputSpec,
  type CalcTerms,
  type CalcValues,
  calcOutputText,
  computeCalc,
} from "./calc";
export {
  CalcInput,
  type CalcInputProps,
  CalcOutput,
  type CalcOutputProps,
  Calculator,
  type CalculatorProps,
} from "./calculator";
export {
  RenderContext,
  type RenderContextValue,
  type ResolvedMedia,
  useRenderContext,
} from "./context";
export { readDataPath, useData, useDataRef } from "./data";
export { field } from "./field";
export {
  type DateStyle,
  formatDate,
  formatDateTime,
  formatFileSize,
  formatNumber,
  formatPrice,
  formatTime,
  formatTimeRange,
  formatWeekday,
  formatWeekdayRange,
  weekdayOf,
} from "./format";
export { Icon, type IconName, type IconProps, iconNames } from "./icon";
export { Image, type ImageProps } from "./image";
export {
  Button,
  type ButtonProps,
  type ButtonVariant,
  Container,
  type ContainerProps,
  Heading,
  type HeadingProps,
  Section,
  type SectionProps,
} from "./layout";
export { Link, type LinkProps, type LinkTo, type ResolvedLink, resolveLink } from "./link";
export { QrCode, type QrCodeProps } from "./qr";
export { RichText, type RichTextProps } from "./rich-text";
export { siteStylesheet } from "./stylesheet";
