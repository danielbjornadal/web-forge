/** Interface text the sections show, in each site locale. */
export type Messages = {
  skipToContent: string;
  home: string;
  menu: string;
  mainNavigation: string;
  footerNavigation: string;
  close: string;
  previous: string;
  next: string;
  closed: string;
  today: string;
  openingHours: string;
  specialHours: string;
  address: string;
  phone: string;
  email: string;
  followUs: string;
  /** The label of the menu and links to the site's other languages. */
  language: string;
  socialLink: (network: string) => string;
  rating: (stars: number) => string;
  openMap: string;
  mapTitle: (address: string) => string;
  videoTitle: string;
  download: string;
  viewLarger: string;
  /** When a section's data was fetched: `Oppdatert 03.12.2026 kl. 15:30`. */
  updated: (time: string) => string;
  form: {
    heading: string;
    name: string;
    email: string;
    phone: string;
    message: string;
    optional: string;
    honeypot: string;
    submit: string;
    sending: string;
    sent: string;
    failed: string;
  };
  booking: {
    /** Shown without script, and while the site takes no bookings. */
    closed: string;
    /** Shown in a preview where the section cannot ask for free times. */
    preview: string;
    /** Told when the form is sent in a preview, which books nothing. */
    previewNotSent: string;
    chooseService: string;
    chooseEmployee: string;
    anyone: string;
    chooseTime: string;
    chooseWindow: string;
    arrivalWindow: string;
    noTimes: string;
    fullyBooked: string;
    earlier: string;
    later: string;
    loading: string;
    name: string;
    email: string;
    phone: string;
    address: string;
    comment: string;
    optional: string;
    honeypot: string;
    submit: string;
    sendRequest: string;
    sending: string;
    sendingRequest: string;
    confirmed: string;
    requested: string;
    failed: string;
    slotTaken: string;
    change: string;
    manageTitle: string;
    cancel: string;
    cancelled: string;
    cannotCancel: string;
    linkInvalid: string;
    statusConfirmed: string;
    statusRequested: string;
    statusCancelled: string;
    /** Of a booking that took place. */
    statusCompleted: string;
    statusDeclined: string;
    /** Of a booking whose customer did not come. */
    statusMissed: string;
    feedbackTitle: string;
    feedbackRating: string;
    /** The box that lets the website show the comment. */
    feedbackPublish: string;
    /** The name the website shows with the comment. */
    feedbackName: string;
    feedbackSubmit: string;
    feedbackSent: string;
    feedbackFailed: string;
    /** The button of a customer who does not want to be asked for feedback. */
    feedbackStop: string;
    feedbackStopped: string;
    minutes: string;
    with: string;
  };
  reviews: {
    /** In place of the name of a customer who gave none. */
    anonymous: string;
    /** Where the reviews come from, on a site that approves them before they are shown. */
    moderated: string;
    /** Where the reviews come from, on a site that shows them at once. */
    unmoderated: string;
    /** Shown in a preview of a site without published reviews. */
    empty: string;
  };
  previewIssue: string;
  previewIssues: (count: number) => string;
  notFound: { title: string; heading: string; text: string; home: string };
};
