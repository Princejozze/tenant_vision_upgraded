/// Kiswahili for every string the app shows.
///
/// Keyed by the English, so a call site reads `tr('Record a payment')` and
/// stays legible to whoever is editing the screen — there is no separate key
/// to look up, and an untranslated string degrades to English rather than to
/// `screens.payments.record_button`.
///
/// This is the built-in copy. [LanguageService] overlays whatever the CDN
/// serves on top, so wording can be corrected without shipping a build; these
/// are the values used until it answers, and offline.
///
/// Written for a landlord in Dar es Salaam, not for a dictionary. "Pangaji"
/// rather than "mkodishwaji", "kodi" for rent, "chumba" for a let room —
/// the words used when money actually changes hands.
const Map<String, String> swahili = {
  'Home': 'Mwanzo',
  // ---- navigation and chrome ---------------------------------------------
  'Dashboard': 'Dashibodi',
  'Property': 'Nyumba',
  'Properties': 'Nyumba',
  'Tenants': 'Wapangaji',
  'Money': 'Fedha',
  'Account': 'Akaunti',
  'Payments': 'Malipo',
  'Overdue': 'Madeni',
  'Reports': 'Ripoti',
  'Utilities': 'Huduma',
  'Utility': 'Huduma',
  'Rooms': 'Vyumba',
  'Tenant Vision': 'Tenant Vision',
  'TENANT VISION': 'TENANT VISION',
  'More': 'Zaidi',
  'Settings': 'Mipangilio',
  'Support': 'Msaada',

  // ---- the common verbs --------------------------------------------------
  'Save': 'Hifadhi',
  'Cancel': 'Ghairi',
  'Delete': 'Futa',
  'Remove': 'Ondoa',
  'Edit': 'Hariri',
  'Add': 'Ongeza',
  'Done': 'Imekamilika',
  'Close': 'Funga',
  'Next': 'Endelea',
  'Skip': 'Ruka',
  'Send': 'Tuma',
  'Share': 'Shiriki',
  'Print': 'Chapisha',
  'Reset': 'Rejesha',
  'Refresh': 'Onyesha upya',
  'Try again': 'Jaribu tena',
  'Not now': 'Si sasa',
  'Keep it': 'Iache',
  'Assign': 'Kabidhi',
  'Sending…': 'Inatuma…',

  // ---- properties ---------------------------------------------------------
  'Add Property': 'Ongeza nyumba',
  'Add New Property': 'Ongeza nyumba mpya',
  'Create Property': 'Tengeneza nyumba',
  'Modify property': 'Badilisha nyumba',
  'Remove property': 'Ondoa nyumba',
  'Property Details': 'Maelezo ya nyumba',
  'Property name': 'Jina la nyumba',
  'Property Name *': 'Jina la nyumba *',
  'City / Region *': 'Jiji / Mkoa *',
  'Street Address *': 'Anwani ya mtaa *',
  'Location': 'Mahali',
  'Address': 'Anwani',
  'All properties': 'Nyumba zote',
  'No Properties Added Yet': 'Bado hakuna nyumba',
  'Property not found.': 'Nyumba haipatikani.',
  'Property updated.': 'Nyumba imesasishwa.',
  'A property needs a name.': 'Nyumba inahitaji jina.',
  'That property is no longer here.': 'Nyumba hii haipo tena.',
  'Could not load your properties': 'Imeshindwa kupakia nyumba zako',
  'Photo of the property': 'Picha ya nyumba',
  'No photo yet': 'Bado hakuna picha',
  'Occupancy': 'Wapangaji waliopo',
  'Vacancies': 'Vyumba vitupu',
  'Monthly rent': 'Kodi ya mwezi',
  'Includes Utilities': 'Inajumuisha huduma',
  'Track water/electricity with rooms': 'Fuatilia maji/umeme kwa kila chumba',
  'What kind of property is this? *': 'Hii ni nyumba ya aina gani? *',
  'Storey building — units on several floors':
      'Ghorofa — vyumba katika ghorofa kadhaa',
  'Single house — several rentable rooms':
      'Nyumba moja — vyumba kadhaa vya kupangisha',
  'Whole house — let as one unit': 'Nyumba nzima — inapangishwa kama kitu kimoja',
  'How many floors? (ground floor is floor 1)':
      'Ghorofa ngapi? (chini ni ghorofa ya 1)',
  'How many rentable rooms?': 'Vyumba vingapi vya kupangisha?',
  'Rentable units on each floor': 'Vyumba vya kupangisha kila ghorofa',
  'Description (Optional)': 'Maelezo (si lazima)',
  'Name, location, photo and its rooms': 'Jina, mahali, picha na vyumba vyake',
  'Comes off your list; history is kept':
      'Inaondoka kwenye orodha; kumbukumbu zinabaki',
  'Create your first property to start managing rooms and leases.':
      'Tengeneza nyumba yako ya kwanza uanze kusimamia vyumba na mikataba.',
  'Rooms are created with it — set the count and go':
      'Vyumba vinatengenezwa nayo — weka idadi na uendelee',
  'Add your first property': 'Ongeza nyumba yako ya kwanza',

  // ---- rooms --------------------------------------------------------------
  'Rooms & Rentable Units': 'Vyumba vya kupangisha',
  'Add room': 'Ongeza chumba',
  'Add a room': 'Ongeza chumba',
  'Delete room': 'Futa chumba',
  'Room number': 'Namba ya chumba',
  'Rent per month (TZS)': 'Kodi kwa mwezi (TZS)',
  'Rename or reprice': 'Badilisha jina au bei',
  'No rooms': 'Hakuna vyumba',
  'No rooms registered yet.': 'Bado hakuna vyumba.',
  'No rooms yet. Add the first one to start letting.':
      'Bado hakuna vyumba. Ongeza cha kwanza uanze kupangisha.',
  'Add units to begin allocating tenants.':
      'Ongeza vyumba uanze kukabidhi wapangaji.',
  'Vacant': 'Kipo wazi',
  'Let': 'Kimepangishwa',
  'Full': 'Vimejaa',
  'Repairs': 'Matengenezo',
  'Reserved': 'Kimehifadhiwa',
  'Empty — ready to let': 'Kipo wazi — tayari kupangisha',
  'No rent set': 'Kodi haijawekwa',
  'Can be agreed later, when a tenant moves in.':
      'Mnaweza kukubaliana baadaye, pangaji atakapoingia.',
  'Changing this does not alter a sitting tenancy.':
      'Kubadilisha hii hakubadilishi mkataba wa pangaji aliyepo.',
  'Houses & rooms': 'Nyumba na vyumba',
  'Add rooms, check vacancies, set rent':
      'Ongeza vyumba, angalia vilivyo wazi, weka kodi',

  // ---- tenants ------------------------------------------------------------
  'Assign Tenant': 'Kabidhi pangaji',
  'Assign Tenant to Room': 'Kabidhi pangaji chumba',
  'Select Property *': 'Chagua nyumba *',
  'Select Vacant Room *': 'Chagua chumba kilicho wazi *',
  'First Name *': 'Jina la kwanza *',
  'Last Name *': 'Jina la mwisho *',
  'Full name': 'Jina kamili',
  'Phone Number': 'Namba ya simu',
  'Phone number': 'Namba ya simu',
  'Phone number (optional)': 'Namba ya simu (si lazima)',
  'Phone': 'Simu',
  'Email Address (Optional)': 'Barua pepe (si lazima)',
  'Email address': 'Barua pepe',
  'Email': 'Barua pepe',
  'Agreed Monthly Rent (TZS) *': 'Kodi ya mwezi mliyokubaliana (TZS) *',
  'Tenancy Start Date *': 'Tarehe ya kuanza upangaji *',
  'The day you hand over the room.': 'Siku unayomkabidhi chumba.',
  'Tenant photo': 'Picha ya pangaji',
  'Tenant *': 'Pangaji *',
  'No Tenants Registered': 'Hakuna wapangaji',
  'No past tenants yet': 'Bado hakuna wapangaji waliotoka',
  'Assign tenants to vacant rooms to track rent and payments.':
      'Kabidhi wapangaji vyumba vilivyo wazi ili kufuatilia kodi na malipo.',
  'Move Out': 'Kutoka',
  'Move out': 'Kutoka',
  'Confirm Move Out': 'Thibitisha kutoka',
  'Move this tenant out?': 'Umtoe pangaji huyu?',
  'Ends the tenancy and frees the room':
      'Inamaliza mkataba na kuacha chumba wazi',
  'Move a tenant in, track overdue, move out':
      'Ingiza pangaji, fuatilia madeni, mtoe',
  'First month already paid': 'Mwezi wa kwanza umeshalipwa',
  'Tick if they paid on moving in, so they are not shown as overdue.':
      'Weka alama kama alilipa alipoingia, ili asionekane ana deni.',
  'Tenancy': 'Upangaji',
  'Stayed': 'Alikaa',
  'Paid in total': 'Jumla aliyolipa',
  'Paid to': 'Amelipa hadi',
  'Rent / month': 'Kodi / mwezi',

  // ---- payments -----------------------------------------------------------
  'Record Payment': 'Andika malipo',
  'Record a payment': 'Andika malipo',
  'Record First Payment': 'Andika malipo ya kwanza',
  'Record Rental Payment': 'Andika malipo ya kodi',
  'Amount Paid (TZS) *': 'Kiasi kilicholipwa (TZS) *',
  'Amount': 'Kiasi',
  'Payment Method *': 'Njia ya malipo *',
  'Date': 'Tarehe',
  'Notes': 'Maelezo',
  'Notes (optional)': 'Maelezo (si lazima)',
  'Notes / Remarks (Optional)': 'Maelezo (si lazima)',
  'Transaction Reference / Receipt ID': 'Kumbukumbu ya muamala / namba ya risiti',
  'Confirm & Issue Receipt': 'Thibitisha na utoe risiti',
  'PAYMENT RECEIPT': 'RISITI YA MALIPO',
  'RECEIVED WITH THANKS FROM': 'TUMEPOKEA KWA SHUKRANI KUTOKA',
  'No Payments Recorded': 'Hakuna malipo yaliyoandikwa',
  'Collect rent, issue receipts, and track revenue seamlessly.':
      'Kusanya kodi, toa risiti, na fuatilia mapato bila usumbufu.',
  'Enter rent received and issue a receipt':
      'Andika kodi uliyopokea na utoe risiti',
  'Please select tenant and enter a valid payment amount.':
      'Tafadhali chagua pangaji na uweke kiasi sahihi cha malipo.',
  'Who owes what': 'Nani anadaiwa nini',
  'Nobody is behind': 'Hakuna mwenye deni',
  'Every tenancy is paid up to date.': 'Kila mkataba umelipwa hadi sasa.',

  // ---- utilities and expenses ---------------------------------------------
  'Add utility type': 'Ongeza aina ya huduma',
  'Utility name': 'Jina la huduma',
  'New bill': 'Bili mpya',
  'New utility bill': 'Bili mpya ya huduma',
  'Raise bill': 'Toa bili',
  'Delete bill': 'Futa bili',
  'Delete this bill?': 'Ufute bili hii?',
  'Delete this expense?': 'Ufute matumizi haya?',
  'Billing month': 'Mwezi wa bili',
  'Total bill': 'Jumla ya bili',
  'How it splits': 'Inavyogawanywa',
  'Show in new bills': 'Ionekane kwenye bili mpya',
  'Usual amount per tenant (optional)':
      'Kiasi cha kawaida kwa kila pangaji (si lazima)',
  'No utility bills yet': 'Bado hakuna bili za huduma',
  'No utility types yet': 'Bado hakuna aina za huduma',
  'Add a utility type before raising a bill.':
      'Ongeza aina ya huduma kabla ya kutoa bili.',
  'Add a property first — utility types belong to one.':
      'Ongeza nyumba kwanza — aina za huduma ni za nyumba.',
  'That property has no active tenants to split the bill between.':
      'Nyumba hii haina wapangaji wa kugawana bili.',
  'Add an expense': 'Ongeza matumizi',
  'Add expense': 'Ongeza matumizi',
  'Expenses': 'Matumizi',
  'Income': 'Mapato',
  'Income and expenses': 'Mapato na matumizi',
  'Net profit': 'Faida halisi',
  'Category': 'Aina',

  // ---- SMS ----------------------------------------------------------------
  'SMS to tenants': 'SMS kwa wapangaji',
  'Send SMS to tenants': 'Tuma SMS kwa wapangaji',
  'Send SMS?': 'Utume SMS?',
  'Send by SMS': 'Tuma kwa SMS',
  'Remind by SMS': 'Kumbusha kwa SMS',
  'Send a message': 'Tuma ujumbe',
  'Send message': 'Tuma ujumbe',
  'Messages': 'Ujumbe',
  'Message': 'Ujumbe',
  'Recently sent': 'Zilizotumwa karibuni',
  'Send at': 'Tuma saa',
  'Chase overdue': 'Kumbusha wenye madeni',
  'Never': 'Kamwe',
  'Weekly': 'Kila wiki',
  'Monthly': 'Kila mwezi',
  'Yearly': 'Kila mwaka',
  '3 days': 'Siku 3',
  '2 weeks': 'Wiki 2',
  'Tap to insert': 'Gusa kuingiza',
  'What the tenant receives…': 'Anachopokea pangaji…',
  'Sent from TENANCY, and logged': 'Inatumwa kutoka TENANCY, na kuhifadhiwa',
  'Chase from my phone': 'Kumbusha kwa simu yangu',
  'Opens WhatsApp, SMS or mail — free': 'Inafungua WhatsApp, SMS au barua — bure',
  'Write something to this tenant only': 'Andika kwa pangaji huyu pekee',
  'Water will be off on Thursday morning…':
      'Maji yatakatwa Alhamisi asubuhi…',
  'The number that will receive the request.':
      'Namba itakayopokea ombi.',
  'Send on WhatsApp': 'Tuma kwa WhatsApp',
  'Send by email': 'Tuma kwa barua pepe',
  'WhatsApp': 'WhatsApp',

  // ---- photos -------------------------------------------------------------
  'Take a photo': 'Piga picha',
  'Choose from gallery': 'Chagua kwenye ghala',
  'Remove photo': 'Ondoa picha',

  // ---- auth ---------------------------------------------------------------
  'Sign in': 'Ingia',
  'Create account': 'Fungua akaunti',
  'Create your account': 'Fungua akaunti yako',
  'Create one free': 'Fungua bure',
  'Password': 'Nenosiri',
  'Confirm password': 'Thibitisha nenosiri',
  'Forgot password?': 'Umesahau nenosiri?',
  'Reset your password': 'Weka nenosiri jipya',
  'Send reset link': 'Tuma kiungo cha kubadilisha',
  'Back to sign in': 'Rudi kuingia',
  'Check your inbox': 'Angalia barua pepe yako',
  'Continue with Google': 'Endelea na Google',
  'Signed in as': 'Umeingia kama',
  'Welcome back. Sign in to your landlord account.':
      'Karibu tena. Ingia kwenye akaunti yako ya mwenye nyumba.',
  'I agree to the Terms of Service and Privacy Policy.':
      'Nakubali Masharti ya Huduma na Sera ya Faragha.',
  'Please fill in all required fields.':
      'Tafadhali jaza sehemu zote zinazohitajika.',

  // ---- plans and billing --------------------------------------------------
  'Your plan': 'Mpango wako',
  'Your usage': 'Matumizi yako',
  'CURRENT': 'ULIONAO',
  'Send request': 'Tuma ombi',
  'Mobile network': 'Mtandao wa simu',
  'Free for one property. Upgrade only when you grow.':
      'Bure kwa nyumba moja. Panda daraja tu unapokua.',

  // ---- dashboard ----------------------------------------------------------
  'Jump to': 'Nenda kwa',
  'What we noticed': 'Tulichoona',
  'Earning nothing while they stay that way':
      'Havileti kipato vikiendelea hivyo',

  // ---- support ------------------------------------------------------------
  'Talk to us': 'Ongea nasi',
  'Send us a message': 'Tutumie ujumbe',
  'Common questions': 'Maswali ya kawaida',
  'What is this about?': 'Ni kuhusu nini?',
  'Subject': 'Kichwa',
  'Tell us what happened, and what you expected.':
      'Tueleze kilichotokea, na ulichotarajia.',
  'Message sent. We will reply within two working days.':
      'Ujumbe umetumwa. Tutajibu ndani ya siku mbili za kazi.',
  'App version': 'Toleo la programu',

  // ---- placeholders in forms ----------------------------------------------
  'e.g. Sunrise Apartments': 'mf. Sunrise Apartments',
  'e.g. Dar es Salaam': 'mf. Dar es Salaam',
  'e.g. Plot 12, Kinondoni Road': 'mf. Kiwanja 12, Barabara ya Kinondoni',
  'e.g. Multi-unit residential complex': 'mf. Jengo la vyumba vingi',
  'e.g. Water, Electricity': 'mf. Maji, Umeme',
  'e.g. 250000': 'mf. 250000',
  'e.g. Roof repair, block B': 'mf. Matengenezo ya paa, block B',
  'e.g. Rent for October 2026': 'mf. Kodi ya Oktoba 2026',
  'A1, G3, Back room…': 'A1, G3, Chumba cha nyuma…',

  // ---- misc ---------------------------------------------------------------
  'Fewer': 'Punguza',
  'Preferences': 'Mapendeleo',
  'Language': 'Lugha',
  'Region': 'Mkoa',

  // ---- month names -------------------------------------------------------
  //
  // Looked up here rather than asked of intl, which would need its Swahili
  // locale data loaded at startup for the sake of twelve words.
  // ---- weekdays ----------------------------------------------------------
  'Monday': 'Jumatatu',
  'Tuesday': 'Jumanne',
  'Wednesday': 'Jumatano',
  'Thursday': 'Alhamisi',
  'Friday': 'Ijumaa',
  'Saturday': 'Jumamosi',
  'Sunday': 'Jumapili',

  // The short forms on the dashboard's week strip. Kept distinct on purpose:
  // Jumatatu, Jumanne, Jumatano, Jumamosi and Jumapili all start "Juma".
  'Mon': 'Jtat',
  'Tue': 'Jnne',
  'Wed': 'Jtan',
  'Thu': 'Alh',
  'Fri': 'Ijm',
  'Sat': 'Jmos',
  'Sun': 'Jpil',

  'January': 'Januari',
  'February': 'Februari',
  'March': 'Machi',
  'April': 'Aprili',
  'May': 'Mei',
  'June': 'Juni',
  'July': 'Julai',
  'August': 'Agosti',
  'September': 'Septemba',
  'October': 'Oktoba',
  'November': 'Novemba',
  'December': 'Desemba',

  // ---- phrases with values in them ---------------------------------------
  //
  // `{0}` is filled in after the lookup, by trp(). A translation may move the
  // slots around; Kiswahili usually puts the count after the noun, which is
  // why 'Chumba {0}' reads correctly where a literal '{0} chumba' would not.
  'Collected in {0}': 'Zilizokusanywa {0}',
  '{0} house': 'Nyumba {0}',
  '{0} houses': 'Nyumba {0}',
  '{0} room': 'Chumba {0}',
  '{0} rooms': 'Vyumba {0}',
  '{0} of {1} rooms taken': 'Vyumba {0} kati ya {1} vimepangwa',
  '{0} tenant is behind': 'Mpangaji {0} amebakisha kodi',
  '{0} tenants are behind': 'Wapangaji {0} wamebakisha kodi',
  'TZS {0} outstanding': 'TZS {0} hazijalipwa',
  '{0} room is empty': 'Chumba {0} kiko wazi',
  '{0} rooms are empty': 'Vyumba {0} viko wazi',
  '{0} vacant': '{0} wazi',
  'Room {0}': 'Chumba {0}',
  'Unit {0}': 'Chumba {0}',
  '{0} · Unit {1}': '{0} · Chumba {1}',
  'Unit {0} (TZS {1})': 'Chumba {0} (TZS {1})',
  'Delete room {0}?': 'Ondoa chumba {0}?',
  'Floor {0}': 'Ghorofa {0}',
  'Remove {0}?': 'Ondoa {0}?',
  '{0} moved out of Unit {1}.': '{0} ameondoka chumba {1}.',
  '{0} (Rent: TZS {1})': '{0} (Kodi: TZS {1})',
  'Tenant {0} allocated successfully!': 'Mpangaji {0} amepangiwa kikamilifu!',
  'Move to {0}?': 'Hamia {0}?',
  'Move to {0}': 'Hamia {0}',
  'Could not open {0}.': 'Imeshindwa kufungua {0}.',
  'Could not produce the receipt: {0}': 'Imeshindwa kutoa risiti: {0}',
  '{0} — {1} on {2}.': '{0} — {1} tarehe {2}.',
  '{0} for {1}, {2}. This cannot be undone.':
      '{0} ya {1}, {2}. Hii haiwezi kurudishwa.',
  '{0} characters': 'herufi {0}',
  'TZS {0} / month': 'TZS {0} / mwezi',
  'the {0} of each month': 'tarehe {0} ya kila mwezi',
  'Paid to {0}': 'Amelipa hadi {0}',
  ' /mo': ' /mwezi',

  // ---- the tenant badge --------------------------------------------------
  'Due day': 'Siku ya kulipa',
  'Moved in': 'Aliingia',
  'Owes': 'Anadaiwa',
  'Balance': 'Salio',
  'Behind on rent': 'Amebakisha kodi',

  // ---- texting one tenant ------------------------------------------------
  'Send the rent reminder to {0}?': 'Tuma kumbusho la kodi kwa {0}?',
  'Message {0}': 'Tuma ujumbe kwa {0}',
  'Goes to {0} from TENANCY.': 'Inakwenda kwa {0} kutoka TENANCY.',
  'no number on file': 'hakuna namba iliyoandikwa',
  'Sent to {0}.': 'Imetumwa kwa {0}.',
  '{0} SMS': 'SMS {0}',
  '{0} SMS — costs {0}×': 'SMS {0} — gharama {0}×',
  '{0} has no payment recorded yet. If they have paid, add it so they are not '
      'shown as overdue.':
      '{0} hakuna malipo yaliyoandikwa bado. Kama walilipa, andika ili '
      'wasionekane wamechelewa.',

  // ---- first run ---------------------------------------------------------
  'Every house,\nevery room.': 'Kila nyumba,\nkila chumba.',
  'Each property and every room in one place, so you can see who is in and '
      'what is empty without opening a notebook.':
      'Kila nyumba na kila chumba mahali pamoja, ili uone waliopo na vilivyo '
      'wazi bila kufungua daftari.',
  'Know who\nhas paid.': 'Jua nani\namelipa.',
  'Record rent the moment it arrives and hand over a receipt. The balance '
      'updates itself, so there is nothing to add up later.':
      'Andika kodi mara inapoingia na umpe mpangaji risiti. Salio linajipanga '
      'lenyewe, hakuna kuhesabu baadaye.',
  'Your next rent day\ncan be quiet.':
      'Siku ijayo ya kodi\ninaweza kuwa tulivu.',
  'A nudge goes out before rent is late, so the month closes clean and you '
      'are not the one chasing.':
      'Kumbusho linatumwa kabla kodi ichelewe, ili mwezi ufungwe salama na '
      'wewe usiwe unakimbizana.',

  // ---- signing in --------------------------------------------------------
  'Sign-in Error': 'Hitilafu ya kuingia',
  'Sign-up Error': 'Hitilafu ya kujisajili',
  'Reset Error': 'Hitilafu ya kubadili neno la siri',
  'Terms Error': 'Hitilafu ya masharti',
  'Already have an account? ': 'Una akaunti tayari? ',
  "Enter the email you signed up with and we'll send a reset link.":
      'Weka barua pepe uliyojisajili nayo na tutakutumia kiungo cha kubadili '
      'neno la siri.',

  // ---- money -------------------------------------------------------------
  //
  // The emoji stay: they carry the meaning at a glance for a landlord who
  // reads slowly, and they are the same in both languages.
  '💵 Cash': '💵 Fedha taslimu',
  '🏦 Bank Transfer': '🏦 Uhamisho wa benki',
  'Cash': 'Fedha taslimu',
  'Rent': 'Kodi',
  'Bank transfer': 'Uhamisho wa benki',
  'Card': 'Kadi',
  'Deposit': 'Amana',
  'Penalty': 'Faini',
  'Other': 'Nyingine',
  'e.g. MPESA-QW892 or Bank Slip #':
      'mf. MPESA-QW892 au namba ya risiti ya benki',
  'That tenant is no longer on file, so the receipt cannot be rebuilt.':
      'Mpangaji huyo hayupo tena kwenye kumbukumbu, hivyo risiti haiwezi '
      'kutengenezwa tena.',
  'Enter an amount greater than zero.': 'Weka kiasi kikubwa kuliko sifuri.',
  'Check the split': 'Angalia mgawanyo',
  'Test mode — this is the AzamPay sandbox. No real money moves.':
      'Hali ya majaribio — hii ni sandbox ya AzamPay. Hakuna fedha halisi '
      'inayotumwa.',
  'Please select property, room, and enter name and rent.':
      'Chagua nyumba, chumba, kisha weka jina na kodi.',

  // ---- the receipt -------------------------------------------------------
  //
  // A tenant keeps this, so it is translated along with the rest. The amount
  // written out in words is still English — see ReceiptService.amountInWords.
  // (PAYMENT RECEIPT and RECEIVED WITH THANKS FROM are above, with the other
  // headings.)
  'AMOUNT PAID': 'KIASI KILICHOLIPWA',
  'For': 'Kwa',
  'Received from': 'Imepokelewa kutoka',
  'Payment method': 'Njia ya malipo',
  'Method': 'Njia',
  'Reference': 'Kumbukumbu',
  'Tenant contact': 'Mawasiliano ya mpangaji',
  'Note': 'Maelezo',
  'For and on behalf of {0}': 'Kwa niaba ya {0}',
  'RECORDED IN TENANT VISION - {0}': 'IMEANDIKWA KWENYE TENANT VISION - {0}',

  // ---- the helper lines under fields -------------------------------------
  //
  // These sit beneath an input or a heading and explain what it is for. They
  // were missed on the first pass because the sentence is written across two
  // or three source lines, below the parameter that carries it.
  'Your password': 'Nenosiri lako',
  'or': 'au',
  'At least 8 characters': 'Angalau herufi 8',
  'Type it again': 'Liandike tena',
  'Shown on the property card.': 'Inaonekana kwenye kadi ya nyumba.',
  'Optional. Helps you tell houses apart at a glance.':
      'Si lazima. Inakusaidia kutofautisha nyumba kwa haraka.',
  'Optional. Used on the tenant record and the contract.':
      'Si lazima. Inatumika kwenye kumbukumbu ya mpangaji na mkataba.',
  'When a tenant moves out their record stays here, with the dates and what '
      'they paid.':
      'Mpangaji anapohama kumbukumbu yake inabaki hapa, pamoja na tarehe na '
      'alicholipa.',

  // ---- what a dialog warns before it acts --------------------------------
  'The room is removed from this property. Only a vacant room can be deleted, '
      'so nobody is displaced by this.':
      'Chumba kinaondolewa kwenye nyumba hii. Ni chumba kilicho wazi tu '
      'kinachoweza kufutwa, hivyo hakuna anayehamishwa.',
  'It comes off your list, and its rooms, tenants and receipts are kept. You '
      'can bring it back from Archived properties.':
      'Inaondoka kwenye orodha yako, na vyumba, wapangaji na risiti zake '
      'zinabaki. Unaweza kuirudisha kutoka Nyumba zilizohifadhiwa.',

  // ---- paying for a plan -------------------------------------------------
  'We will send a payment request to your phone. Approve it with your mobile '
      'money PIN and your plan changes as soon as it is confirmed.':
      'Tutatuma ombi la malipo kwenye simu yako. Idhinisha kwa PIN yako ya '
      'fedha za simu na mpango wako utabadilika mara tu utakapothibitishwa.',
  'Enter a valid Tanzanian mobile number, for example 0748 100 100.':
      'Weka namba sahihi ya simu ya Tanzania, mfano 0748 100 100.',
  'You pay by mobile money: a payment prompt arrives on your phone. '
      'Your plan changes the moment the payment is confirmed — we never '
      'see your PIN.':
      'Unalipa kwa fedha za simu: ombi la malipo linafika kwenye simu yako. '
      'Mpango wako unabadilika mara malipo yanapothibitishwa — sisi hatuoni '
      'PIN yako.',

  // ---- the SMS settings screen -------------------------------------------
  'Rent reminders go out at this hour.': 'Kumbusho za kodi hutumwa saa hii.',
  'How often to repeat while a tenant is behind.':
      'Mara ngapi kurudia wakati mpangaji amebakisha kodi.',
  'Tap any message to change the wording. Placeholders are filled in for each '
      'tenant.':
      'Gusa ujumbe wowote kubadili maneno. Nafasi hujazwa kwa kila mpangaji.',
  'Nothing sent yet. Messages appear here once they go out, with whether they '
      'arrived.':
      'Hakuna kilichotumwa bado. Ujumbe utaonekana hapa mara utakapotoka, '
      'pamoja na kama ulifika.',

  // ---- spoken to a screen reader, not shown ------------------------------
  'edit': 'hariri',
  'toggle': 'badili',
  'delete': 'futa',

  // ---- the dashboard's own wording ---------------------------------------
  'History': 'Historia',
  "Don't have an account? ": 'Huna akaunti? ',
  'Good morning': 'Habari za asubuhi',
  'Good afternoon': 'Habari za mchana',
  'Good evening': 'Habari za jioni',
  'No rent falls due in the next 7 days.':
      'Hakuna kodi inayodaiwa katika siku 7 zijazo.',
  '{0} tenancy falls due in the next 7 days.':
      'Upangaji {0} unadaiwa katika siku 7 zijazo.',
  '{0} tenancies fall due in the next 7 days.':
      'Upangaji {0} unadaiwa katika siku 7 zijazo.',
  'nobody behind': 'hakuna aliyebaki',
  'need chasing': 'wanahitaji kufuatiliwa',
  'all let': 'vyote vimepangwa',
  'to fill': 'vya kujaza',
  "Record {0}'s rent?": 'Andika kodi ya {0}?',

  // ---- searching and switching the view ----------------------------------
  'Search by name, area or street': 'Tafuta kwa jina, eneo au mtaa',
  'Search by name, phone, property or room':
      'Tafuta kwa jina, simu, nyumba au chumba',
  'No property matches “{0}”.': 'Hakuna nyumba inayolingana na “{0}”.',
  'No tenant matches “{0}”.': 'Hakuna mpangaji anayelingana na “{0}”.',
  'Clear search': 'Futa utafutaji',
  'Cards': 'Kadi',
  'List': 'Orodha',
  'Property options': 'Chaguo za nyumba',
  'Included': 'Zimejumuishwa',
  'Metered': 'Kwa mita',

  // ---- the tenant badge's menu -------------------------------------------
  'Tenant options': 'Chaguo za mpangaji',
  'Tenancy options': 'Chaguo za upangaji',
  'Download tenant record': 'Pakua kumbukumbu ya mpangaji',
  'Details, photo and every payment, as a PDF':
      'Maelezo, picha na kila malipo, kama PDF',
  'Send a rent reminder': 'Tuma kumbusho la kodi',
  'Message this tenant': 'Tuma ujumbe kwa mpangaji huyu',
  'Could not build the record: {0}': 'Imeshindwa kutengeneza kumbukumbu: {0}',

  // ---- the downloadable tenant record ------------------------------------
  'Tenant record': 'Kumbukumbu ya mpangaji',
  'TENANT RECORD': 'KUMBUKUMBU YA MPANGAJI',
  'The tenancy': 'Upangaji',
  'Payments ({0})': 'Malipo ({0})',
  'No payments recorded.': 'Hakuna malipo yaliyoandikwa.',
  'No photo': 'Hakuna picha',
  'National ID': 'Kitambulisho cha taifa',
  'Next of kin': 'Ndugu wa karibu',
  'Room': 'Chumba',
  'Lease ends': 'Mkataba unaisha',
  'Status': 'Hali',
  'month': 'mwezi',
  'Rent expected to date': 'Kodi inayotarajiwa hadi sasa',
  'Received': 'Iliyopokelewa',
  'Outstanding': 'Inayodaiwa',
  'Paid through': 'Amelipa hadi',
  'Active': 'Anaishi',
  'In grace period': 'Katika muda wa nyongeza',
  'Moved out': 'Amehama',
  'Evicted': 'Amefukuzwa',
  'completed': 'imekamilika',
  'pending': 'inasubiri',
  'started': 'imeanza',
  'failed': 'imeshindikana',
  'cancelled': 'imeghairiwa',

  // Joins whose order happens to be the same in both languages. They are here
  // rather than built with string interpolation so a translation CAN reorder
  // them — a greeting that puts the name first, a date that leads with the
  // day — without the screen being touched.
  '{0}, {1}': '{0}, {1}',
  '{0}, {1} {2}': '{0}, {1} {2}',

  // ---- plans, and the way up while online payment is off -----------------
  'Plans': 'Mipango',
  'See plans': 'Angalia mipango',
  'Contact us to upgrade': 'Wasiliana nasi kupanda daraja',
  'Plan limit reached': 'Umefikia kikomo cha mpango',
  'Not included in your plan': 'Haipo kwenye mpango wako',
  'To add more, move up a plan from the Plans page.':
      'Kuongeza zaidi, panda daraja la mpango kwenye ukurasa wa Mipango.',
  'To add more, move up a plan. Plans are switched on by our team once you '
      'have paid by M-Pesa or bank transfer — message us and we will take it '
      'from there.':
      'Kuongeza zaidi, panda daraja la mpango. Timu yetu huwasha mpango mara '
      'unapolipa kwa M-Pesa au benki — tutumie ujumbe nasi tutashughulikia.',
  'Paid plans are switched on by our team once you have paid by M-Pesa or '
      'bank transfer. Message us on WhatsApp or by email and we will take it '
      'from there.':
      'Timu yetu huwasha mipango ya kulipia mara unapolipa kwa M-Pesa au '
      'benki. Tutumie ujumbe kwa WhatsApp au barua pepe nasi tutashughulikia.',
  'Could not open WhatsApp or email. Write to {0}.':
      'Imeshindwa kufungua WhatsApp au barua pepe. Andika kwa {0}.',
  'WhatsApp {0} · {1}': 'WhatsApp {0} · {1}',

  // ---- what went wrong, said plainly -------------------------------------
  'Could not save.': 'Imeshindwa kuhifadhi.',
  'Could not add that tenant.': 'Imeshindwa kumwongeza mpangaji huyo.',
  'Could not move out tenant.': 'Imeshindwa kumtoa mpangaji.',
  'Could not record that payment.': 'Imeshindwa kuandika malipo hayo.',
  'Could not create the property.': 'Imeshindwa kutengeneza nyumba.',
  'Could not add that room.': 'Imeshindwa kuongeza chumba hicho.',

  // ---- the first month, recorded as a payment ----------------------------
  'Records one month’s rent as paid, with a receipt.':
      'Inaandika kodi ya mwezi mmoja kama imelipwa, pamoja na risiti.',
  'Paid by': 'Amelipa kwa',
  'The tenant was added, but the first month’s rent was not recorded. '
      'Record it from Payments.':
      'Mpangaji ameongezwa, lakini kodi ya mwezi wa kwanza haikuandikwa. '
      'Iandike kutoka Malipo.',

  // ---- former tenants, and what a record shows ---------------------------
  'Balance on exit': 'Deni alipohama',
  'Rent received': 'Kodi iliyopokelewa',
  'Settled at move-in': 'Iliyolipwa wakati wa kuingia',
  'Other payments': 'Malipo mengine',

  // ---- utility types and bills -------------------------------------------
  'Make inactive': 'Zima',
  'Make active': 'Washa',
  'Delete {0}?': 'Ufute {0}?',
  'Bills already raised for it are kept, with their amounts.':
      'Bili zilizokwisha tolewa zinabaki, pamoja na viwango vyake.',
  'Could not delete that utility type.':
      'Imeshindwa kufuta aina hiyo ya huduma.',
  'Could not delete that bill.': 'Imeshindwa kufuta bili hiyo.',
  'Could not update that share.': 'Imeshindwa kusasisha sehemu hiyo.',
  'Could not save the bill.': 'Imeshindwa kuhifadhi bili.',
  'Enter the usual amount in whole shillings, digits only.':
      'Weka kiasi cha kawaida kwa shilingi kamili, tarakimu tu.',
  'A fixed amount per tenant needs the amount, in whole shillings.':
      'Kiasi maalum kwa kila mpangaji kinahitaji kiasi hicho, kwa shilingi '
      'kamili.',
  'Whole shillings.': 'Shilingi kamili.',
  'Each tenant pays the usual amount set on this utility: TZS {0}.':
      'Kila mpangaji analipa kiasi cha kawaida cha huduma hii: TZS {0}.',
  'You enter each tenant’s share next. The bill total is what they add up to.':
      'Hatua inayofuata utaweka sehemu ya kila mpangaji. Jumla ya bili ni '
      'jumla ya sehemu hizo.',
  'Enter the bill total in whole shillings, more than zero.':
      'Weka jumla ya bili kwa shilingi kamili, zaidi ya sifuri.',
  'Split equally. Where it does not divide exactly, the first tenants by room '
      'number pay one shilling more.':
      'Imegawanywa sawa. Isipogawanyika kamili, wapangaji wa kwanza kwa namba '
      'ya chumba hulipa shilingi moja zaidi.',
  'Set a whole-shilling amount per tenant on this utility type first.':
      'Kwanza weka kiasi cha shilingi kamili kwa kila mpangaji kwenye aina hii '
      'ya huduma.',
  'TZS {0} for each tenant.': 'TZS {0} kwa kila mpangaji.',
  '{0} bill raised for {1}.': 'Bili ya {0} imetolewa kwa {1}.',
  'Each tenant’s share': 'Sehemu ya kila mpangaji',
  'Leave a share empty to leave that tenant off this bill.':
      'Acha sehemu wazi ili mpangaji huyo asiwe kwenye bili hii.',
  'Shares are whole shillings, in digits only.':
      'Sehemu ni shilingi kamili, kwa tarakimu tu.',
  'Bill total: {0}': 'Jumla ya bili: {0}',
  '(moved out)': '(amehama)',
  'That total is too large.': 'Jumla hiyo ni kubwa mno.',
  'Who is this bill for?': 'Bili hii ni ya nani?',
  'Tick the tenants this bill is for. It is split equally between them.':
      'Weka alama kwa wapangaji wa bili hii. Inagawanywa sawa kati yao.',

  // ---- receipts: money received, never "paid in full"; void when cancelled
  // ASCII only — the PDF's built-in font has no em dash.
  '{0} receipt': 'Risiti ya {0}',
  'PAYMENT RECEIVED': 'MALIPO YAMEPOKELEWA',
  'VOID - PAYMENT CANCELLED': 'BATILI - MALIPO YAMEFUTWA',
  'VOID - this payment was cancelled.': 'BATILI - malipo haya yalifutwa.',
  'Payment received. Thank you.': 'Malipo yamepokelewa. Asante.',
  'AMOUNT (VOID)': 'KIASI (BATILI)',
  'Premises': 'Jengo',
  'Void': 'Batili',
  '{0} (moved out, owes TZS {1})': '{0} (amehama, anadaiwa TZS {1})',
  '{0} has moved out. Record what they paid towards what they owe.':
      '{0} amehama. Andika alicholipa kupunguza deni lake.',

  // ---- SMS on the Free plan, and messages still in the queue -------------
  'Announcements are not included in the Free plan.':
      'Matangazo hayamo kwenye mpango wa Bure.',
  'Your own wording is not included in the Free plan. Messages go out in the '
      'standard wording.':
      'Maneno yako mwenyewe hayamo kwenye mpango wa Bure. Ujumbe hutumwa kwa '
      'maneno ya kawaida.',
  'On the Free plan, messages go out in the standard wording shown here. '
      'Upgrade to write your own.':
      'Kwenye mpango wa Bure, ujumbe hutumwa kwa maneno ya kawaida '
      'yanayoonekana hapa. Panda daraja uandike yako mwenyewe.',
  'Queued for {0}. It will go out within a few minutes.':
      'Umepangwa kwa {0}. Utatumwa ndani ya dakika chache.',

  // Looked up at run time — tr(type.billingType.label), tr(problem) — so the
  // source scan does not ask for them; they are here so they translate.
  'Split equally between tenants': 'Gawanya sawa kati ya wapangaji',
  'Fixed amount per tenant': 'Kiasi maalum kwa kila mpangaji',
  'I set each tenant’s share': 'Naweka sehemu ya kila mpangaji',
  'Only tenants who opt in': 'Wapangaji ninaowachagua tu',
  'Choose at least one tenant for this bill.':
      'Chagua angalau mpangaji mmoja kwa bili hii.',
  'The bill total must be a whole number of shillings above zero.':
      'Jumla ya bili lazima iwe shilingi kamili zaidi ya sifuri.',
  'Every share must be a whole number of shillings above zero.':
      'Kila sehemu lazima iwe shilingi kamili zaidi ya sifuri.',
  'The shares must add up to the bill total exactly.':
      'Sehemu lazima zifikie jumla ya bili kamili.',
  'There is already a bill for this utility in that month.':
      'Tayari kuna bili ya huduma hii kwa mwezi huo.',
};
