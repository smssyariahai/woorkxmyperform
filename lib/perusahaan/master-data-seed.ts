// Source of truth master data perusahaan — WOORK Company Management 2.1
// Fase 1 (Smart Autocomplete + Master Data).
//
// Dipakai oleh: scripts/seed-company-master-data.ts (upsert idempotent ke
// master DB), API publik /api/public/master-data/* (fallback bila tabel
// belum termigrasi), dan lib/perusahaan/constants.ts (fallback UI).
// JANGAN edit daftar ini tanpa sinkronisasi seed + konstanta fallback.
//
// Code industri = UPPER_SNAKE dari nama Inggris; slug = kebab-case nama.
// Pengecualian kode (kompatibilitas mundur dengan nilai Organization.industry
// yang sudah tersimpan di tenant DB dari 56 key lama): ECOMMERCE_JASA,
// EDUTECH, FNB, GROCERY_TECH, HOTEL_VILLAS, HRTECH,
// PAYMENT_GATEWAY_REMITTANCE — ketujuh code ini dipertahankan apa adanya
// meski derivasi strict dari nama barunya akan berbeda.
// Alias/keyword HANYA yang tercantum di brief Fase 1; sisanya kosong.

export interface MasterIndustrySeed {
  code: string;
  name: string;
  slug: string;
  description: string | null;
  category: string;
  searchKeywords: string[];
  aliases: string[];
  sortOrder: number;
}

export interface MasterBusinessTypeSeed {
  code: string;
  name: string;
  description: string | null;
  sortOrder: number;
}

export interface MasterBusinessEntityTypeSeed {
  code: string;
  name: string;
  description: string | null;
  sortOrder: number;
}

export const MASTER_INDUSTRIES: MasterIndustrySeed[] = [
  { code: "ACCOUNTING_TAX_AUDIT_FIRM", name: "Accounting, Tax & Audit Firm", slug: "accounting-tax-audit-firm", description: null, category: "Keuangan", searchKeywords: ["akuntansi", "pajak", "audit"], aliases: ["Akuntansi"], sortOrder: 1 },
  { code: "AGRICULTURE", name: "Agriculture", slug: "agriculture", description: null, category: "Pertanian & Kelautan", searchKeywords: ["pertanian"], aliases: ["Pertanian"], sortOrder: 2 },
  { code: "AI_DATA_ANALYTICS", name: "AI & Data Analytics", slug: "ai-data-analytics", description: null, category: "Teknologi", searchKeywords: [], aliases: [], sortOrder: 3 },
  { code: "ANIMATION_FILM_PRODUCTION_HOUSE", name: "Animation, Film & Production House (PH)", slug: "animation-film-production-house-ph", description: null, category: "Perdagangan & Jasa", searchKeywords: [], aliases: [], sortOrder: 4 },
  { code: "ARCHITECTURE_INTERIOR_DESIGN", name: "Architecture & Interior Design", slug: "architecture-interior-design", description: null, category: "Properti & Konstruksi", searchKeywords: [], aliases: [], sortOrder: 5 },
  { code: "ASSOCIATION_ORGANISASI_PROFESI", name: "Association / Organisasi Profesi", slug: "association-organisasi-profesi", description: null, category: "Pemerintahan & Sosial", searchKeywords: [], aliases: [], sortOrder: 6 },
  { code: "AUTOMOTIVE", name: "Automotive", slug: "automotive", description: null, category: "Manufaktur", searchKeywords: [], aliases: [], sortOrder: 7 },
  { code: "AUTOMOTIVE_REPAIR_BENGKEL_CAR_WASH", name: "Automotive Repair / Bengkel & Car Wash", slug: "automotive-repair-bengkel-car-wash", description: null, category: "Perdagangan & Jasa", searchKeywords: ["bengkel"], aliases: ["Bengkel"], sortOrder: 8 },
  { code: "AVIATION_AEROSPACE", name: "Aviation & Aerospace", slug: "aviation-aerospace", description: null, category: "Transportasi & Logistik", searchKeywords: [], aliases: [], sortOrder: 9 },
  { code: "BANKING", name: "Banking", slug: "banking", description: null, category: "Keuangan", searchKeywords: ["bank"], aliases: ["Bank"], sortOrder: 10 },
  { code: "BEAUTY_CLINIC_AESTHETIC", name: "Beauty Clinic & Aesthetic", slug: "beauty-clinic-aesthetic", description: null, category: "Kesehatan", searchKeywords: [], aliases: [], sortOrder: 11 },
  { code: "BPR_BPRS", name: "BPR / BPRS", slug: "bpr-bprs", description: null, category: "Keuangan", searchKeywords: ["bank", "perkreditan"], aliases: ["BPR", "BPRS"], sortOrder: 12 },
  { code: "BUILDING_MATERIALS_TOKO_BANGUNAN", name: "Building Materials / Toko Bangunan", slug: "building-materials-toko-bangunan", description: null, category: "Perdagangan & Jasa", searchKeywords: [], aliases: [], sortOrder: 13 },
  { code: "BUMN_BUMD", name: "BUMN / BUMD", slug: "bumn-bumd", description: null, category: "Pemerintahan & Sosial", searchKeywords: ["bumn", "bumd"], aliases: [], sortOrder: 14 },
  { code: "BUSINESS_MANAGEMENT_CONSULTING", name: "Business & Management Consulting", slug: "business-management-consulting", description: null, category: "Perdagangan & Jasa", searchKeywords: [], aliases: [], sortOrder: 15 },
  { code: "CAPITAL_MARKET", name: "Capital Market", slug: "capital-market", description: null, category: "Keuangan", searchKeywords: [], aliases: [], sortOrder: 16 },
  { code: "CEMENT_CERAMICS_GLASS", name: "Cement, Ceramics & Glass", slug: "cement-ceramics-glass", description: null, category: "Manufaktur", searchKeywords: [], aliases: [], sortOrder: 17 },
  { code: "CHEMICAL", name: "Chemical", slug: "chemical", description: null, category: "Manufaktur", searchKeywords: [], aliases: [], sortOrder: 18 },
  { code: "CHILDCARE_ELDERCARE", name: "Childcare & Eldercare (Daycare & Perawatan Lansia)", slug: "childcare-eldercare-daycare-perawatan-lansia", description: null, category: "Kesehatan", searchKeywords: [], aliases: [], sortOrder: 19 },
  { code: "COMMUNITY_KOMUNITAS_KLUB", name: "Community / Komunitas & Klub", slug: "community-komunitas-klub", description: null, category: "Pemerintahan & Sosial", searchKeywords: [], aliases: [], sortOrder: 20 },
  { code: "CONSTRUCTION_CIVIL_ENGINEERING", name: "Construction & Civil Engineering", slug: "construction-civil-engineering", description: null, category: "Properti & Konstruksi", searchKeywords: ["konstruksi"], aliases: ["Konstruksi"], sortOrder: 21 },
  { code: "CONTENT_CREATOR_MCN_TALENT_MANAGEMENT", name: "Content Creator, MCN & Talent Management", slug: "content-creator-mcn-talent-management", description: null, category: "Perdagangan & Jasa", searchKeywords: [], aliases: [], sortOrder: 22 },
  { code: "COSMETIC", name: "Cosmetic", slug: "cosmetic", description: null, category: "Manufaktur", searchKeywords: [], aliases: [], sortOrder: 23 },
  { code: "COURSES", name: "Courses", slug: "courses", description: null, category: "Pendidikan", searchKeywords: ["pendidikan", "kursus"], aliases: [], sortOrder: 24 },
  { code: "CREDIT_GUARANTEE_LEMBAGA_PENJAMINAN", name: "Credit Guarantee / Lembaga Penjaminan", slug: "credit-guarantee-lembaga-penjaminan", description: null, category: "Keuangan", searchKeywords: [], aliases: [], sortOrder: 25 },
  { code: "CROWDFUNDING_DONATION", name: "Crowdfunding / Donation", slug: "crowdfunding-donation", description: null, category: "Keuangan", searchKeywords: [], aliases: [], sortOrder: 26 },
  { code: "CRYPTO_EXCHANGERS", name: "Crypto Exchangers", slug: "crypto-exchangers", description: null, category: "Keuangan", searchKeywords: [], aliases: [], sortOrder: 27 },
  { code: "CYBERSECURITY", name: "Cybersecurity", slug: "cybersecurity", description: null, category: "Teknologi", searchKeywords: [], aliases: [], sortOrder: 28 },
  { code: "DEFENSE_MILITARY", name: "Defense & Military (Pertahanan & Alutsista)", slug: "defense-military-pertahanan-alutsista", description: null, category: "Pemerintahan & Sosial", searchKeywords: [], aliases: [], sortOrder: 29 },
  { code: "DIGITAL_MARKETING_CREATIVE_AGENCY", name: "Digital Marketing & Creative Agency", slug: "digital-marketing-creative-agency", description: null, category: "Perdagangan & Jasa", searchKeywords: [], aliases: [], sortOrder: 30 },
  { code: "ECOMMERCE_JASA", name: "eCommerce Jasa / Service", slug: "ecommerce-jasa-service", description: null, category: "Perdagangan & Jasa", searchKeywords: [], aliases: [], sortOrder: 31 },
  { code: "ECOMMERCE_PROPERTY", name: "eCommerce Property", slug: "ecommerce-property", description: null, category: "Properti & Konstruksi", searchKeywords: [], aliases: [], sortOrder: 32 },
  { code: "ECOMMERCE_TRAVEL", name: "eCommerce Travel", slug: "ecommerce-travel", description: null, category: "Transportasi & Logistik", searchKeywords: [], aliases: [], sortOrder: 33 },
  { code: "ECOMMERCE_MARKETPLACE", name: "eCommerce / Marketplace", slug: "ecommerce-marketplace", description: null, category: "Perdagangan & Jasa", searchKeywords: [], aliases: [], sortOrder: 34 },
  { code: "EDUTECH", name: "Education Tech (EduTech)", slug: "education-tech-edutech", description: null, category: "Pendidikan", searchKeywords: ["pendidikan", "edutech"], aliases: [], sortOrder: 35 },
  { code: "EDUCATIONAL_INSTITUTION", name: "Educational Institution (Non-Formal / Bimbel / PAUD)", slug: "educational-institution-non-formal-bimbel-paud", description: null, category: "Pendidikan", searchKeywords: ["pendidikan", "bimbel", "paud"], aliases: [], sortOrder: 36 },
  { code: "ELECTRONIC", name: "Electronic", slug: "electronic", description: null, category: "Manufaktur", searchKeywords: [], aliases: [], sortOrder: 37 },
  { code: "ENERGY_UTILITIES", name: "Energy & Utilities", slug: "energy-utilities", description: null, category: "Energi & Pertambangan", searchKeywords: [], aliases: [], sortOrder: 38 },
  { code: "ENTERTAINMENT_RECREATION", name: "Entertainment & Recreation", slug: "entertainment-recreation", description: null, category: "Perdagangan & Jasa", searchKeywords: [], aliases: [], sortOrder: 39 },
  { code: "ENVIRONMENTAL_CARBON_SERVICES", name: "Environmental & Carbon Services (Lingkungan & Bursa Karbon)", slug: "environmental-carbon-services-lingkungan-bursa-karbon", description: null, category: "Lainnya", searchKeywords: [], aliases: [], sortOrder: 40 },
  { code: "EVENT_ORGANIZER_WEDDING_ORGANIZER", name: "Event Organizer (EO) & Wedding Organizer (WO)", slug: "event-organizer-eo-wedding-organizer-wo", description: null, category: "Perdagangan & Jasa", searchKeywords: [], aliases: [], sortOrder: 41 },
  { code: "EXPEDITION", name: "Expedition", slug: "expedition", description: null, category: "Transportasi & Logistik", searchKeywords: [], aliases: [], sortOrder: 42 },
  { code: "FACILITY_MANAGEMENT_CLEANING_SERVICE", name: "Facility Management / Cleaning Service", slug: "facility-management-cleaning-service", description: null, category: "Perdagangan & Jasa", searchKeywords: [], aliases: [], sortOrder: 43 },
  { code: "FASHION", name: "Fashion", slug: "fashion", description: null, category: "Manufaktur", searchKeywords: [], aliases: [], sortOrder: 44 },
  { code: "FISHERY_MARINE_AQUACULTURE", name: "Fishery & Marine / Aquaculture", slug: "fishery-marine-aquaculture", description: null, category: "Pertanian & Kelautan", searchKeywords: ["perikanan"], aliases: ["Perikanan"], sortOrder: 45 },
  { code: "FITNESS_GYM_SPORTS_CENTER", name: "Fitness, Gym & Sports Center", slug: "fitness-gym-sports-center", description: null, category: "Kesehatan", searchKeywords: [], aliases: [], sortOrder: 46 },
  { code: "FMCG_CPG", name: "FMCG / CPG", slug: "fmcg-cpg", description: null, category: "Manufaktur", searchKeywords: [], aliases: [], sortOrder: 47 },
  { code: "FNB", name: "Food & Beverages (F&B)", slug: "food-beverages-f-b", description: null, category: "Perdagangan & Jasa", searchKeywords: ["kuliner", "restoran", "makanan", "minuman"], aliases: ["Kuliner", "Restoran"], sortOrder: 48 },
  { code: "FORESTRY_PLANTATION", name: "Forestry & Plantation (Sawit, Karet, dll.)", slug: "forestry-plantation-sawit-karet-dll", description: null, category: "Pertanian & Kelautan", searchKeywords: ["perkebunan", "kehutanan"], aliases: ["Perkebunan", "Kehutanan"], sortOrder: 49 },
  { code: "FUNERAL_CEMETERY_SERVICES", name: "Funeral & Cemetery Services", slug: "funeral-cemetery-services", description: null, category: "Perdagangan & Jasa", searchKeywords: [], aliases: [], sortOrder: 50 },
  { code: "FURNITURE", name: "Furniture", slug: "furniture", description: null, category: "Manufaktur", searchKeywords: [], aliases: [], sortOrder: 51 },
  { code: "GAMING", name: "Gaming", slug: "gaming", description: null, category: "Teknologi", searchKeywords: [], aliases: [], sortOrder: 52 },
  { code: "GOVERNMENT_PEMERINTAHAN", name: "Government / Pemerintahan", slug: "government-pemerintahan", description: null, category: "Pemerintahan & Sosial", searchKeywords: [], aliases: [], sortOrder: 53 },
  { code: "GROCERY_TECH", name: "Grocery / GroceryTech", slug: "grocery-grocerytech", description: null, category: "Perdagangan & Jasa", searchKeywords: [], aliases: [], sortOrder: 54 },
  { code: "HEALTHTECH", name: "HealthTech", slug: "healthtech", description: null, category: "Kesehatan", searchKeywords: [], aliases: [], sortOrder: 55 },
  { code: "HEAVY_EQUIPMENT", name: "Heavy Equipment (Alat Berat)", slug: "heavy-equipment-alat-berat", description: null, category: "Manufaktur", searchKeywords: [], aliases: [], sortOrder: 56 },
  { code: "HOSPITAL", name: "Hospital", slug: "hospital", description: null, category: "Kesehatan", searchKeywords: ["rumah sakit", "hospital"], aliases: ["Rumah Sakit"], sortOrder: 57 },
  { code: "HOTEL_VILLAS", name: "Hotel Group / Villas", slug: "hotel-group-villas", description: null, category: "Perdagangan & Jasa", searchKeywords: ["hotel"], aliases: ["Hotel"], sortOrder: 58 },
  { code: "HRTECH", name: "Human Resource Tech (HRTech / Management)", slug: "human-resource-tech-hrtech-management", description: null, category: "Teknologi", searchKeywords: [], aliases: [], sortOrder: 59 },
  { code: "HR_PAYROLL_OUTSOURCING", name: "Human Resource / Payroll Outsourcing", slug: "human-resource-payroll-outsourcing", description: null, category: "Perdagangan & Jasa", searchKeywords: [], aliases: [], sortOrder: 60 },
  { code: "INSURANCE_INSURTECH", name: "Insurance & InsurTech", slug: "insurance-insurtech", description: null, category: "Keuangan", searchKeywords: ["asuransi"], aliases: ["Asuransi"], sortOrder: 61 },
  { code: "INTERNATIONAL_ORGANIZATION_EMBASSY", name: "International Organization & Embassy", slug: "international-organization-embassy", description: null, category: "Pemerintahan & Sosial", searchKeywords: [], aliases: [], sortOrder: 62 },
  { code: "ISP_DATA_CENTER", name: "ISP & Data Center", slug: "isp-data-center", description: null, category: "Teknologi", searchKeywords: [], aliases: [], sortOrder: 63 },
  { code: "IT_SOLUTION", name: "IT Solution", slug: "it-solution", description: null, category: "Teknologi", searchKeywords: ["software", "it", "teknologi"], aliases: [], sortOrder: 64 },
  { code: "JEWELRY_GOLD", name: "Jewelry & Gold", slug: "jewelry-gold", description: null, category: "Perdagangan & Jasa", searchKeywords: ["gadai", "emas", "perhiasan"], aliases: [], sortOrder: 65 },
  { code: "KOPERASI_JASA", name: "Koperasi Jasa", slug: "koperasi-jasa", description: null, category: "Keuangan", searchKeywords: ["koperasi"], aliases: [], sortOrder: 66 },
  { code: "KOPERASI_PEGAWAI", name: "Koperasi Pegawai", slug: "koperasi-pegawai", description: null, category: "Keuangan", searchKeywords: ["koperasi"], aliases: [], sortOrder: 67 },
  { code: "KOPERASI_SERBA_USAHA", name: "Koperasi Serba Usaha", slug: "koperasi-serba-usaha", description: null, category: "Keuangan", searchKeywords: ["koperasi"], aliases: [], sortOrder: 68 },
  { code: "KOPERASI_SIMPAN_PINJAM", name: "Koperasi Simpan Pinjam", slug: "koperasi-simpan-pinjam", description: null, category: "Keuangan", searchKeywords: ["koperasi"], aliases: [], sortOrder: 69 },
  { code: "KOPERASI_SIMPAN_PINJAM_SYARIAH", name: "Koperasi Simpan Pinjam Syariah", slug: "koperasi-simpan-pinjam-syariah", description: null, category: "Keuangan", searchKeywords: ["koperasi", "simpan pinjam", "syariah"], aliases: ["KSPPS", "Koperasi Syariah"], sortOrder: 70 },
  { code: "LABORATORIUM", name: "Laboratorium", slug: "laboratorium", description: null, category: "Kesehatan", searchKeywords: [], aliases: [], sortOrder: 71 },
  { code: "LAUNDRY_DRY_CLEANING", name: "Laundry & Dry Cleaning", slug: "laundry-dry-cleaning", description: null, category: "Perdagangan & Jasa", searchKeywords: [], aliases: [], sortOrder: 72 },
  { code: "LEGAL_LAW_FIRM_NOTARY", name: "Legal / Law Firm & Notary", slug: "legal-law-firm-notary", description: null, category: "Perdagangan & Jasa", searchKeywords: ["hukum", "notaris", "pengacara"], aliases: ["Hukum", "Notaris"], sortOrder: 73 },
  { code: "LOGISTICS", name: "Logistics", slug: "logistics", description: null, category: "Transportasi & Logistik", searchKeywords: ["logistik"], aliases: ["Logistik"], sortOrder: 74 },
  { code: "MARITIME_SHIPPING", name: "Maritime & Shipping (Pelayaran & Perkapalan)", slug: "maritime-shipping-pelayaran-perkapalan", description: null, category: "Transportasi & Logistik", searchKeywords: [], aliases: [], sortOrder: 75 },
  { code: "MEDIA_PR_ADVERTISING_EVENTS", name: "Media / PR / Advertising / Events", slug: "media-pr-advertising-events", description: null, category: "Perdagangan & Jasa", searchKeywords: [], aliases: [], sortOrder: 76 },
  { code: "MEDICAL_CLINIC", name: "Medical Clinic", slug: "medical-clinic", description: null, category: "Kesehatan", searchKeywords: ["klinik"], aliases: ["Klinik"], sortOrder: 77 },
  { code: "MEDICAL_DEVICES_HEALTHCARE_EQUIPMENT", name: "Medical Devices & Healthcare Equipment (Alkes)", slug: "medical-devices-healthcare-equipment-alkes", description: null, category: "Kesehatan", searchKeywords: [], aliases: [], sortOrder: 78 },
  { code: "MICROFINANCE_INSTITUTION_LKM", name: "Microfinance Institution / LKM", slug: "microfinance-institution-lkm", description: null, category: "Keuangan", searchKeywords: [], aliases: [], sortOrder: 79 },
  { code: "MINING", name: "Mining", slug: "mining", description: null, category: "Energi & Pertambangan", searchKeywords: ["pertambangan"], aliases: ["Pertambangan"], sortOrder: 80 },
  { code: "MLM", name: "MLM", slug: "mlm", description: null, category: "Perdagangan & Jasa", searchKeywords: [], aliases: [], sortOrder: 81 },
  { code: "MONEY_CHANGER_VALAS", name: "Money Changer / Valas", slug: "money-changer-valas", description: null, category: "Keuangan", searchKeywords: [], aliases: [], sortOrder: 82 },
  { code: "MULTIFINANCE_LEASING", name: "Multifinance / Leasing", slug: "multifinance-leasing", description: null, category: "Keuangan", searchKeywords: ["pembiayaan"], aliases: ["Pembiayaan"], sortOrder: 83 },
  { code: "NGO_LSM", name: "NGO / LSM", slug: "ngo-lsm", description: null, category: "Pemerintahan & Sosial", searchKeywords: [], aliases: [], sortOrder: 84 },
  { code: "OIL_GAS", name: "Oil & Gas (Migas)", slug: "oil-gas-migas", description: null, category: "Energi & Pertambangan", searchKeywords: ["migas"], aliases: ["Migas"], sortOrder: 85 },
  { code: "ONLINE_MOBILE_POS", name: "Online / Mobile POS", slug: "online-mobile-pos", description: null, category: "Teknologi", searchKeywords: [], aliases: [], sortOrder: 86 },
  { code: "OUTSOURCING", name: "Outsourcing", slug: "outsourcing", description: null, category: "Perdagangan & Jasa", searchKeywords: [], aliases: [], sortOrder: 87 },
  { code: "P2P_LENDING", name: "P2P Lending (Konsumtif)", slug: "p2p-lending-konsumtif", description: null, category: "Keuangan", searchKeywords: ["pinjaman online"], aliases: ["Pinjaman Online"], sortOrder: 88 },
  { code: "PACKAGING_PRINTING", name: "Packaging & Printing", slug: "packaging-printing", description: null, category: "Manufaktur", searchKeywords: [], aliases: [], sortOrder: 89 },
  { code: "PAPER_PULP", name: "Paper & Pulp", slug: "paper-pulp", description: null, category: "Manufaktur", searchKeywords: [], aliases: [], sortOrder: 90 },
  { code: "PAYMENT_GATEWAY_REMITTANCE", name: "Payment / Payment Gateway / Remittance", slug: "payment-payment-gateway-remittance", description: null, category: "Keuangan", searchKeywords: ["pembayaran"], aliases: ["Pembayaran"], sortOrder: 91 },
  { code: "PEGADAIAN_PAWNSHOP", name: "Pegadaian / Pawnshop", slug: "pegadaian-pawnshop", description: null, category: "Keuangan", searchKeywords: ["gadai", "pawnshop"], aliases: ["Gadai"], sortOrder: 92 },
  { code: "PENSION_FUND", name: "Pension Fund (Dana Pensiun / DPLK)", slug: "pension-fund-dana-pensiun-dplk", description: null, category: "Keuangan", searchKeywords: [], aliases: [], sortOrder: 93 },
  { code: "PET_SHOP_VETERINARY", name: "Pet Shop & Veterinary", slug: "pet-shop-veterinary", description: null, category: "Kesehatan", searchKeywords: [], aliases: [], sortOrder: 94 },
  { code: "PHARMACEUTICAL_MANUFACTURING", name: "Pharmaceutical Manufacturing", slug: "pharmaceutical-manufacturing", description: null, category: "Kesehatan", searchKeywords: ["farmasi"], aliases: ["Farmasi"], sortOrder: 95 },
  { code: "PHARMACY", name: "Pharmacy", slug: "pharmacy", description: null, category: "Kesehatan", searchKeywords: ["apotek", "farmasi"], aliases: ["Apotek"], sortOrder: 96 },
  { code: "PHOTOGRAPHY_VIDEOGRAPHY_SERVICES", name: "Photography & Videography Services", slug: "photography-videography-services", description: null, category: "Perdagangan & Jasa", searchKeywords: [], aliases: [], sortOrder: 97 },
  { code: "PLASTICS_RUBBER", name: "Plastics & Rubber", slug: "plastics-rubber", description: null, category: "Manufaktur", searchKeywords: [], aliases: [], sortOrder: 98 },
  { code: "PORT_TERMINAL_OPERATIONS", name: "Port & Terminal Operations (Kepelabuhanan)", slug: "port-terminal-operations-kepelabuhanan", description: null, category: "Transportasi & Logistik", searchKeywords: [], aliases: [], sortOrder: 99 },
  { code: "PROPERTY_REAL_ESTATE", name: "Property & Real Estate", slug: "property-real-estate", description: null, category: "Properti & Konstruksi", searchKeywords: ["properti"], aliases: ["Properti"], sortOrder: 100 },
  { code: "RELIGIOUS_INSTITUTION", name: "Religious Institution (Masjid, Gereja, Pesantren, LAZ)", slug: "religious-institution-masjid-gereja-pesantren-laz", description: null, category: "Pemerintahan & Sosial", searchKeywords: [], aliases: [], sortOrder: 101 },
  { code: "RENEWABLE_ENERGY", name: "Renewable Energy", slug: "renewable-energy", description: null, category: "Energi & Pertambangan", searchKeywords: ["energi terbarukan"], aliases: ["Energi Terbarukan"], sortOrder: 102 },
  { code: "RENTAL_LEASING", name: "Rental & Leasing", slug: "rental-leasing", description: null, category: "Perdagangan & Jasa", searchKeywords: [], aliases: [], sortOrder: 103 },
  { code: "RESEARCH_DEVELOPMENT_LEMBAGA_RISET", name: "Research & Development / Lembaga Riset", slug: "research-development-lembaga-riset", description: null, category: "Teknologi", searchKeywords: [], aliases: [], sortOrder: 104 },
  { code: "SAAS", name: "SaaS (Software as a Service)", slug: "saas-software-as-a-service", description: null, category: "Teknologi", searchKeywords: ["software", "saas"], aliases: ["Software"], sortOrder: 105 },
  { code: "SALON_BARBERSHOP_SPA", name: "Salon, Barbershop & Spa", slug: "salon-barbershop-spa", description: null, category: "Perdagangan & Jasa", searchKeywords: [], aliases: [], sortOrder: 106 },
  { code: "SCHOOLS", name: "Schools", slug: "schools", description: null, category: "Pendidikan", searchKeywords: ["pendidikan", "sekolah"], aliases: [], sortOrder: 107 },
  { code: "SECURITY_SERVICES", name: "Security Services (BUJP)", slug: "security-services-bujp", description: null, category: "Perdagangan & Jasa", searchKeywords: [], aliases: [], sortOrder: 108 },
  { code: "SHIPBUILDING_MARINE_ENGINEERING", name: "Shipbuilding & Marine Engineering (Galangan Kapal)", slug: "shipbuilding-marine-engineering-galangan-kapal", description: null, category: "Manufaktur", searchKeywords: [], aliases: [], sortOrder: 109 },
  { code: "SME_LENDING", name: "SME Lending", slug: "sme-lending", description: null, category: "Keuangan", searchKeywords: [], aliases: [], sortOrder: 110 },
  { code: "SOCIAL_COMMERCE_ENABLER", name: "Social Commerce & Enabler", slug: "social-commerce-enabler", description: null, category: "Perdagangan & Jasa", searchKeywords: [], aliases: [], sortOrder: 111 },
  { code: "STEEL_METAL", name: "Steel & Metal", slug: "steel-metal", description: null, category: "Manufaktur", searchKeywords: [], aliases: [], sortOrder: 112 },
  { code: "STREAMING_OTT_PLATFORM", name: "Streaming & OTT Platform", slug: "streaming-ott-platform", description: null, category: "Teknologi", searchKeywords: [], aliases: [], sortOrder: 113 },
  { code: "SUPERMARKET_MINIMARKET_HYPERMARKET", name: "Supermarket / Minimarket / Hypermarket", slug: "supermarket-minimarket-hypermarket", description: null, category: "Perdagangan & Jasa", searchKeywords: [], aliases: [], sortOrder: 114 },
  { code: "TELECOMMUNICATION", name: "Telecommunication (Telco)", slug: "telecommunication-telco", description: null, category: "Teknologi", searchKeywords: ["telekomunikasi"], aliases: ["Telekomunikasi"], sortOrder: 115 },
  { code: "TEXTILE_GARMENTS", name: "Textile & Garments", slug: "textile-garments", description: null, category: "Manufaktur", searchKeywords: ["tekstil", "garmen"], aliases: ["Tekstil", "Garmen"], sortOrder: 116 },
  { code: "TICKETING", name: "Ticketing", slug: "ticketing", description: null, category: "Perdagangan & Jasa", searchKeywords: [], aliases: [], sortOrder: 117 },
  { code: "TOBACCO_VAPE_INDUSTRY", name: "Tobacco & Vape Industry", slug: "tobacco-vape-industry", description: null, category: "Manufaktur", searchKeywords: [], aliases: [], sortOrder: 118 },
  { code: "TOYS_SPORTS_MUSICAL_INSTRUMENTS", name: "Toys, Sports & Musical Instruments", slug: "toys-sports-musical-instruments", description: null, category: "Manufaktur", searchKeywords: [], aliases: [], sortOrder: 119 },
  { code: "TRADING_EXPORT_IMPORT", name: "Trading & Export-Import", slug: "trading-export-import", description: null, category: "Perdagangan & Jasa", searchKeywords: [], aliases: [], sortOrder: 120 },
  { code: "TRANSLATION_LOCALIZATION_SERVICES", name: "Translation & Localization Services", slug: "translation-localization-services", description: null, category: "Perdagangan & Jasa", searchKeywords: [], aliases: [], sortOrder: 121 },
  { code: "TRANSPORTATION", name: "Transportation", slug: "transportation", description: null, category: "Transportasi & Logistik", searchKeywords: ["transportasi"], aliases: ["Transportasi"], sortOrder: 122 },
  { code: "TRAVEL", name: "Travel", slug: "travel", description: null, category: "Transportasi & Logistik", searchKeywords: ["travel"], aliases: ["Travel Agent"], sortOrder: 123 },
  { code: "UNIVERSITIES", name: "Universities", slug: "universities", description: null, category: "Pendidikan", searchKeywords: ["pendidikan", "universitas"], aliases: [], sortOrder: 124 },
  { code: "VENTURE_CAPITAL_PRIVATE_EQUITY", name: "Venture Capital & Private Equity", slug: "venture-capital-private-equity", description: null, category: "Keuangan", searchKeywords: ["modal ventura"], aliases: ["Modal Ventura"], sortOrder: 125 },
  { code: "WASTE_MANAGEMENT_RECYCLING", name: "Waste Management & Recycling", slug: "waste-management-recycling", description: null, category: "Lainnya", searchKeywords: ["sampah"], aliases: ["Pengelolaan Sampah"], sortOrder: 126 },
  { code: "WEALTH_MANAGEMENT_ROBO_ADVISOR", name: "Wealth Management / Robo-Advisor", slug: "wealth-management-robo-advisor", description: null, category: "Keuangan", searchKeywords: [], aliases: [], sortOrder: 127 },
  { code: "WHOLESALE_DISTRIBUTION", name: "Wholesale & Distribution", slug: "wholesale-distribution", description: null, category: "Perdagangan & Jasa", searchKeywords: [], aliases: [], sortOrder: 128 },
  { code: "YAYASAN_KEAGAMAAN", name: "Yayasan Keagamaan", slug: "yayasan-keagamaan", description: null, category: "Pemerintahan & Sosial", searchKeywords: [], aliases: [], sortOrder: 129 },
  { code: "YAYASAN_KEMANUSIAAN", name: "Yayasan Kemanusiaan", slug: "yayasan-kemanusiaan", description: null, category: "Pemerintahan & Sosial", searchKeywords: [], aliases: [], sortOrder: 130 },
  { code: "YAYASAN_SOSIAL", name: "Yayasan Sosial", slug: "yayasan-sosial", description: null, category: "Pemerintahan & Sosial", searchKeywords: [], aliases: [], sortOrder: 131 },
  { code: "LAINNYA", name: "Lainnya... (Ketik Sendiri)", slug: "lainnya-ketik-sendiri", description: null, category: "Lainnya", searchKeywords: [], aliases: [], sortOrder: 132 },
];

export const MASTER_BUSINESS_TYPES: MasterBusinessTypeSeed[] = [
  { code: "UMKM", name: "Usaha Perorangan/UMKM", description: null, sortOrder: 1 },
  { code: "BADAN_USAHA", name: "Badan Usaha (PT, PT Perorangan, CV, dan sejenisnya)", description: null, sortOrder: 2 },
];

// Catatan umum bentuk badan usaha (brief Fase 1): klasifikasi
// bisnis/institusi WOORK, bukan penetapan bentuk hukum yang sama.
export const ENTITY_TYPE_DESCRIPTION =
  'Klasifikasi bisnis/institusi WOORK, bukan penetapan bentuk hukum yang sama';

export const MASTER_BUSINESS_ENTITY_TYPES: MasterBusinessEntityTypeSeed[] = [
  { code: "PT", name: "PT (Perseroan Terbatas)", description: ENTITY_TYPE_DESCRIPTION, sortOrder: 1 },
  { code: "PT_PERORANGAN", name: "PT Perorangan", description: ENTITY_TYPE_DESCRIPTION, sortOrder: 2 },
  { code: "CV", name: "CV (Persekutuan Komanditer)", description: ENTITY_TYPE_DESCRIPTION, sortOrder: 3 },
  { code: "FIRMA", name: "Firma (Fa)", description: ENTITY_TYPE_DESCRIPTION, sortOrder: 4 },
  { code: "PERSEKUTUAN_PERDATA", name: "Persekutuan Perdata (Maatschap)", description: ENTITY_TYPE_DESCRIPTION, sortOrder: 5 },
  { code: "YAYASAN", name: "Yayasan", description: ENTITY_TYPE_DESCRIPTION, sortOrder: 6 },
  { code: "PERKUMPULAN_ASOSIASI", name: "Perkumpulan / Asosiasi", description: ENTITY_TYPE_DESCRIPTION, sortOrder: 7 },
  { code: "KOPERASI", name: "Koperasi", description: ENTITY_TYPE_DESCRIPTION, sortOrder: 8 },
  { code: "BMT", name: "BMT (Baitul Maal wat Tamwil)", description: ENTITY_TYPE_DESCRIPTION, sortOrder: 9 },
  { code: "BANK_UMUM_SYARIAH", name: "Bank Umum / Bank Syariah", description: ENTITY_TYPE_DESCRIPTION, sortOrder: 10 },
  { code: "BPR", name: "BPR (Bank Perkreditan Rakyat)", description: ENTITY_TYPE_DESCRIPTION, sortOrder: 11 },
  { code: "BPRS", name: "BPRS (Bank Pembiayaan Rakyat Syariah)", description: ENTITY_TYPE_DESCRIPTION, sortOrder: 12 },
  { code: "PJP", name: "Penyedia Jasa Pembayaran (PJP)", description: ENTITY_TYPE_DESCRIPTION, sortOrder: 13 },
  { code: "DANA_PENSIUN", name: "Dana Pensiun (Dapen)", description: ENTITY_TYPE_DESCRIPTION, sortOrder: 14 },
  { code: "BUMN", name: "BUMN (Badan Usaha Pemerintah)", description: ENTITY_TYPE_DESCRIPTION, sortOrder: 15 },
  { code: "BUMD", name: "BUMD (Badan Usaha Milik Daerah)", description: ENTITY_TYPE_DESCRIPTION, sortOrder: 16 },
  { code: "BUMDES", name: "BUMDes (Badan Usaha Milik Desa)", description: ENTITY_TYPE_DESCRIPTION, sortOrder: 17 },
  { code: "BADAN_LAYANAN_UMUM", name: "Badan Layanan Umum (BLU / BLUD)", description: ENTITY_TYPE_DESCRIPTION, sortOrder: 18 },
  { code: "KEMENTERIAN", name: "Kementerian", description: ENTITY_TYPE_DESCRIPTION, sortOrder: 19 },
  { code: "LEMBAGA_PEMERINTAHAN", name: "Lembaga Pemerintahan", description: ENTITY_TYPE_DESCRIPTION, sortOrder: 20 },
  { code: "PEMERINTAH_DAERAH", name: "Pemerintah Daerah (Pemprov / Pemkab / Pemkot)", description: ENTITY_TYPE_DESCRIPTION, sortOrder: 21 },
  { code: "PERGURUAN_TINGGI", name: "Perguruan Tinggi", description: ENTITY_TYPE_DESCRIPTION, sortOrder: 22 },
  { code: "ORMAS_LSM", name: "Ormas / LSM", description: ENTITY_TYPE_DESCRIPTION, sortOrder: 23 },
  { code: "BENTUK_USAHA_TETAP", name: "Bentuk Usaha Tetap (BUT / Kantor Perwakilan Asing)", description: ENTITY_TYPE_DESCRIPTION, sortOrder: 24 },
];
