import type { Database } from './DatabaseInterface';
import { 
  type PropertyListing, 
  type UserProfile, 
  type ViewingRequest, 
  type AgencyDetails, 
  type RequestStatus, 
  type ServiceProvider, 
  type ServiceCategory,
  type UserRole,
  type AgencyFeed,
  type FeedListing,
  type FeedImportResult
} from './schema';
import { parseFeedUrl, parseAndValidateFeed, transformProperty } from './feedParser';

// Helper to generate IDs
const generateId = () => Math.random().toString(36).substring(2, 11);

// Static Mock Users
const INITIAL_USERS: UserProfile[] = [
  {
    id: 'user-apex',
    email: 'info@apexlettings.co.uk',
    full_name: 'Arthur Pendelton (Apex Lettings)',
    role: 'agency',
    phone: '+44 20 7946 0192',
    avatar_url: 'https://images.unsplash.com/photo-1560250097-0b93528c311a?auto=format&fit=crop&w=150&q=80',
    created_at: new Date(Date.now() - 365 * 24 * 60 * 60 * 1000).toISOString()
  },
  {
    id: 'user-prestige',
    email: 'contact@prestigeproperties.com',
    full_name: 'Elena Rostova (Prestige Properties)',
    role: 'agency',
    phone: '+44 20 7946 0855',
    avatar_url: 'https://images.unsplash.com/photo-1573496359142-b8d87734a5a2?auto=format&fit=crop&w=150&q=80',
    created_at: new Date(Date.now() - 200 * 24 * 60 * 60 * 1000).toISOString()
  },
  {
    id: 'user-sarah',
    email: 'sarah.j@gmail.com',
    full_name: 'Sarah Jenkins',
    role: 'landlord',
    phone: '+44 7700 900077',
    avatar_url: 'https://images.unsplash.com/photo-1494790108377-be9c29b29330?auto=format&fit=crop&w=150&q=80',
    created_at: new Date(Date.now() - 50 * 24 * 60 * 60 * 1000).toISOString()
  },
  {
    id: 'user-seeker',
    email: 'alex.flatseeker@gmail.com',
    full_name: 'Alex Mercer',
    role: 'seeker',
    phone: '+44 7700 900543',
    avatar_url: 'https://images.unsplash.com/photo-1500648767791-00dcc994a43e?auto=format&fit=crop&w=150&q=80',
    created_at: new Date(Date.now() - 10 * 24 * 60 * 60 * 1000).toISOString()
  },
  {
    id: 'user-admin',
    email: 'admin@londonflat.uk',
    full_name: 'LondonFlat Admin',
    role: 'admin',
    phone: '+447576040868',
    avatar_url: 'https://images.unsplash.com/photo-1560250097-0b93528c311a?auto=format&fit=crop&w=150&q=80',
    created_at: new Date(Date.now() - 365 * 24 * 60 * 60 * 1000).toISOString()
  }
];

// Static Mock Agencies
const INITIAL_AGENCIES: AgencyDetails[] = [
  {
    id: 'agency-apex',
    user_id: 'user-apex',
    company_name: 'Apex London Living',
    logo_url: 'https://images.unsplash.com/photo-1486406146926-c627a92ad1ab?auto=format&fit=crop&w=150&q=80',
    license_number: 'LN/2021/08492',
    phone: '+44 20 7946 0192',
    office_address: '14 Berkeley Square, Mayfair, London, W1J 6ER',
    website: 'https://apex-london-flat.uk',
    created_at: new Date(Date.now() - 365 * 24 * 60 * 60 * 1000).toISOString(),
    is_verified: true
  },
  {
    id: 'agency-prestige',
    user_id: 'user-prestige',
    company_name: 'Prestige Properties London',
    logo_url: 'https://images.unsplash.com/photo-1454165804606-c3d57bc86b40?auto=format&fit=crop&w=150&q=80',
    license_number: 'LN/2019/33104',
    phone: '+44 20 7946 0855',
    office_address: '88 Canary Wharf Tower, London, E14 5AA',
    website: 'https://prestige-londonflat.uk',
    created_at: new Date(Date.now() - 200 * 24 * 60 * 60 * 1000).toISOString(),
    is_verified: true
  }
];

// Static Mock Property Listings
const INITIAL_LISTINGS: PropertyListing[] = [
  {
    id: 'listing-demo-1',
    provider_id: 'user-apex',
    title: 'Example listing — Double Room in a Marylebone Mews House',
    description: 'Sample listing: this entry is shown to demonstrate how a premium room is presented on LondonFlat and is not an offer of a real property. It illustrates the layout only — a bright double room in a quiet mews house a few minutes from Marylebone High Street, sharing with two professionals, with bills and a weekly clean included.',
    price_per_month: 1450,
    deposit: 1675,
    address: '14 Chiltern Street, Marylebone',
    borough: 'Westminster',
    postcode: 'W1U 7QR',
    type: 'room',
    listing_purpose: 'rent',
    property_status: 'available',
    bedrooms: 3,
    bathrooms: 2,
    available_from: '2026-12-01',
    is_bills_included: true,
    amenities: ['Superfast Wifi', 'Bills Included', 'Weekly Cleaner', 'Furnished', 'Washing Machine', 'Mews House'],
    images: [
      'https://images.unsplash.com/photo-1522771739844-6a9f6d5f14af?auto=format&fit=crop&w=800&q=80',
      'https://images.unsplash.com/photo-1556911220-e15b29be8c8f?auto=format&fit=crop&w=800&q=80',
      'https://images.unsplash.com/photo-1484154218962-a197022b5858?auto=format&fit=crop&w=800&q=80'
    ],
    is_verified: false,
    latitude: 51.5188,
    longitude: -0.152,
    created_at: new Date(Date.now() - 60 * 60 * 1000).toISOString()
  },
  {
    id: 'listing-1',
    provider_id: 'user-apex',
    title: 'Luxury Double Room in Knightsbridge Duplex Flat',
    description: 'A spectacular, spacious double bedroom available in an executive duplex apartment in the heart of Knightsbridge. This premium property features a high-end shared marble kitchen, underfloor heating, and a private balcony overlooking quiet residential gardens. Only a 3-minute walk to Harrods and Knightsbridge Station. Sharing with two quiet, respectful finance professionals.',
    price_per_month: 1650,
    deposit: 1900,
    address: '22 Hans Place, Knightsbridge',
    borough: 'Kensington & Chelsea',
    postcode: 'SW1X 0EP',
    type: 'room',
    listing_purpose: 'rent',
    property_status: 'available',
    bedrooms: 3,
    bathrooms: 2,
    available_from: '2025-07-01',
    is_bills_included: true,
    amenities: ['Superfast Wifi', 'Underfloor Heating', 'Weekly Cleaner', '24/7 Concierge', 'Balcony', 'Washing Machine'],
    images: [
      'https://images.unsplash.com/photo-1522771739844-6a9f6d5f14af?auto=format&fit=crop&w=800&q=80',
      'https://images.unsplash.com/photo-1556911220-e15b29be8c8f?auto=format&fit=crop&w=800&q=80',
      'https://images.unsplash.com/photo-1484154218962-a197022b5858?auto=format&fit=crop&w=800&q=80'
    ],
    is_verified: true,
    latitude: 51.498,
    longitude: -0.163,
    created_at: new Date(Date.now() - 4 * 24 * 60 * 60 * 1000).toISOString()
  },
  {
    id: 'listing-2',
    provider_id: 'user-prestige',
    title: 'Sleek Modern 1-Bedroom Apartment in Shoreditch',
    description: 'This ultra-modern 1-bedroom flat in a boutique development offers the pinnacle of Shoreditch living. Features floor-to-ceiling industrial-style windows, exposed brickwork, custom integrated kitchen appliances, and private secure bike storage. Exceptionally quiet while being steps away from the trendiest bars, cafes, and Old Street Station (Northern Line).',
    price_per_month: 2400,
    deposit: 2400,
    address: '88 Tabernacle Street, Shoreditch',
    borough: 'Hackney',
    postcode: 'EC2A 4AA',
    type: 'entire_flat',
    listing_purpose: 'rent',
    property_status: 'available',
    bedrooms: 1,
    bathrooms: 1,
    available_from: '2025-06-25',
    is_bills_included: false,
    amenities: ['Integrated Kitchen', 'Secure Bike Storage', 'Hyperoptic Broadband', 'Dishwasher', 'Roof Terrace Access'],
    images: [
      'https://images.unsplash.com/photo-1502672260266-1c1ef2d93688?auto=format&fit=crop&w=800&q=80',
      'https://images.unsplash.com/photo-1502005229762-fc1b2b812ca5?auto=format&fit=crop&w=800&q=80',
      'https://images.unsplash.com/photo-1502672012214-27dccd68155b?auto=format&fit=crop&w=800&q=80'
    ],
    is_verified: true,
    latitude: 51.527,
    longitude: -0.084,
    created_at: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString()
  },
  {
    id: 'listing-3',
    provider_id: 'user-sarah',
    title: 'Elegant Double Ensuite Room near Camden Lock',
    description: 'Beautiful double ensuite room in a large, bright private Victorian terrace home. Quietly situated on a lovely tree-lined street just behind Camden Market. You will share this clean, premium home with me (the homeowner, an interior designer) and one very small, well-behaved hypo-allergenic poodle. Bills are all-inclusive, and includes professional deep-cleaning of shared spaces fortnightly.',
    price_per_month: 1100,
    deposit: 1100,
    address: '14 Hartland Road, Camden Lock',
    borough: 'Camden',
    postcode: 'NW1 8DJ',
    type: 'room',
    listing_purpose: 'rent',
    property_status: 'available',
    bedrooms: 2,
    bathrooms: 2,
    available_from: '2025-07-15',
    is_bills_included: true,
    amenities: ['Private Ensuite', 'All Bills Included', 'Fortnightly Cleaner', 'Victorian Fireplace', 'Private Garden Patio', 'Fiber Wifi'],
    images: [
      'https://images.unsplash.com/photo-1598928506311-c55ded91a20c?auto=format&fit=crop&w=800&q=80',
      'https://images.unsplash.com/photo-1564013799919-ab600027ffc6?auto=format&fit=crop&w=800&q=80',
      'https://images.unsplash.com/photo-1513694203232-719a280e022f?auto=format&fit=crop&w=800&q=80'
    ],
    is_verified: true,
    latitude: 51.543,
    longitude: -0.146,
    created_at: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString()
  },
  {
    id: 'listing-sale-1',
    provider_id: 'user-apex',
    title: 'Luxury 3-Bedroom Penthouse in Marylebone',
    description: 'An exquisite 3-bedroom penthouse offering unparalleled views of the London skyline. This brand-new residence features bespoke finishes, a private terrace, and access to 5-star residential amenities.',
    price: 3850000,
    deposit: 0,
    address: '42 Chiltern Street, Marylebone',
    borough: 'Westminster',
    postcode: 'W1U 7PR',
    type: 'entire_flat',
    listing_purpose: 'sale',
    property_status: 'available',
    bedrooms: 3,
    bathrooms: 3.5,
    available_from: '2025-06-01',
    is_bills_included: false,
    amenities: ['Private Terrace', '24/7 Concierge', 'Valet Parking', 'Resident Gym', 'Climate Control'],
    images: [
      'https://images.unsplash.com/photo-1600585154340-be6161a56a0c?auto=format&fit=crop&w=800&q=80',
      'https://images.unsplash.com/photo-1600596542815-ffad4c1539a9?auto=format&fit=crop&w=800&q=80'
    ],
    is_verified: true,
    latitude: 51.520,
    longitude: -0.155,
    created_at: new Date(Date.now() - 10 * 24 * 60 * 60 * 1000).toISOString()
  },
  {
    id: 'listing-sale-2',
    provider_id: 'user-prestige',
    title: 'Modern 2-Bedroom Apartment in Battersea Power Station',
    description: 'Live in an icon. This stunning 2-bedroom apartment in the historic Battersea Power Station development offers modern luxury with historic charm.',
    price: 1450000,
    deposit: 0,
    address: 'Circus West Village, Battersea',
    borough: 'Wandsworth',
    postcode: 'SW11 8EZ',
    type: 'entire_flat',
    listing_purpose: 'sale',
    property_status: 'under_offer',
    bedrooms: 2,
    bathrooms: 2,
    available_from: '2025-07-01',
    is_bills_included: false,
    amenities: ['River Views', 'Roof Garden', 'Underfloor Heating', 'On-site Cinema', '24-hour Security'],
    images: [
      'https://images.unsplash.com/photo-1512918728675-ed5a9ecdebfd?auto=format&fit=crop&w=800&q=80',
      'https://images.unsplash.com/photo-1493809842364-78817add7ffb?auto=format&fit=crop&w=800&q=80'
    ],
    is_verified: true,
    latitude: 51.482,
    longitude: -0.144,
    created_at: new Date(Date.now() - 5 * 24 * 60 * 60 * 1000).toISOString()
  },
  {
    id: 'listing-4',
    provider_id: 'user-sarah',
    title: 'Bright Studio Flat in Hampstead Village',
    description: 'A charming self-contained studio in the heart of picturesque Hampstead Village. Recently refurbished with a modern kitchenette, underfloor heating, and private street entrance. Moments from Hampstead Heath and the Northern Line.',
    price_per_month: 1350,
    deposit: 1350,
    address: '7 Flask Walk, Hampstead',
    borough: 'Camden',
    postcode: 'NW3 1HJ',
    type: 'room',
    listing_purpose: 'rent',
    property_status: 'available',
    bedrooms: 1,
    bathrooms: 1,
    available_from: '2025-08-01',
    is_bills_included: true,
    amenities: ['Studio', 'Underfloor Heating', 'Private Entrance', 'Furnished', 'Fibre Wifi'],
    images: [
      'https://images.unsplash.com/photo-1536376072262-38c0135946c8?auto=format&fit=crop&w=800&q=80',
      'https://images.unsplash.com/photo-1560448204-e02f11c3d0e2?auto=format&fit=crop&w=800&q=80'
    ],
    is_verified: true,
    latitude: 51.558,
    longitude: -0.179,
    created_at: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString()
  },
  {
    id: 'listing-5',
    provider_id: 'user-apex',
    title: 'Spacious 2-Bed Flat in Canary Wharf',
    description: 'Executive 2-bedroom apartment on the 22nd floor with panoramic Thames views. Floor-to-ceiling windows, integrated smart home system, residents\' gym and pool. 5-minute walk to Canary Wharf station.',
    price_per_month: 3200,
    deposit: 3200,
    address: '10 Park Drive, Canary Wharf',
    borough: 'Tower Hamlets',
    postcode: 'E14 9ZW',
    type: 'entire_flat',
    listing_purpose: 'rent',
    property_status: 'available',
    bedrooms: 2,
    bathrooms: 2,
    available_from: '2025-07-20',
    is_bills_included: false,
    amenities: ['River Views', 'Gym', 'Pool', 'Concierge', 'Smart Home', 'Parking'],
    images: [
      'https://images.unsplash.com/photo-1545324418-cc1a3fa10c00?auto=format&fit=crop&w=800&q=80',
      'https://images.unsplash.com/photo-1512917774080-9991f1c4c750?auto=format&fit=crop&w=800&q=80'
    ],
    is_verified: true,
    latitude: 51.504,
    longitude: -0.019,
    created_at: new Date(Date.now() - 6 * 24 * 60 * 60 * 1000).toISOString()
  },
  {
    id: 'listing-6',
    provider_id: 'user-prestige',
    title: 'Period Conversion 1-Bed in Notting Hill',
    description: 'Beautifully restored first-floor flat in a white stucco Victorian terrace. High ceilings, original cornicing, sash windows, and a west-facing private balcony. Portobello Road and the vintage market are on your doorstep.',
    price_per_month: 2100,
    deposit: 2100,
    address: '42 Lansdowne Road, Notting Hill',
    borough: 'Kensington & Chelsea',
    postcode: 'W11 3LP',
    type: 'entire_flat',
    listing_purpose: 'rent',
    property_status: 'available',
    bedrooms: 1,
    bathrooms: 1,
    available_from: '2025-08-10',
    is_bills_included: false,
    amenities: ['Balcony', 'High Ceilings', 'Original Features', 'Dishwasher', 'Bike Storage'],
    images: [
      'https://images.unsplash.com/photo-1501183638710-841dd1904471?auto=format&fit=crop&w=800&q=80',
      'https://images.unsplash.com/photo-1556020685-ae41abfc9365?auto=format&fit=crop&w=800&q=80'
    ],
    is_verified: true,
    latitude: 51.515,
    longitude: -0.207,
    created_at: new Date(Date.now() - 5 * 24 * 60 * 60 * 1000).toISOString()
  },
  {
    id: 'listing-7',
    provider_id: 'user-sarah',
    title: 'Ensuite Room in Angel Townhouse',
    description: 'Large double ensuite room on the top floor of a quiet Islington townhouse. Skylight windows, built-in wardrobes, and exclusive use of the roof terrace. Sharing with one friendly professional and a rescue cat.',
    price_per_month: 980,
    deposit: 980,
    address: '18 Duncan Street, Angel',
    borough: 'Islington',
    postcode: 'N1 8BW',
    type: 'room',
    listing_purpose: 'rent',
    property_status: 'available',
    bedrooms: 3,
    bathrooms: 2,
    available_from: '2025-07-05',
    is_bills_included: true,
    amenities: ['Ensuite', 'Roof Terrace', 'All Bills Included', 'Washing Machine', 'Garden'],
    images: [
      'https://images.unsplash.com/photo-1560185007-cde436f6a4d0?auto=format&fit=crop&w=800&q=80',
      'https://images.unsplash.com/photo-1493809842364-78817add7ffb?auto=format&fit=crop&w=800&q=80'
    ],
    is_verified: true,
    latitude: 51.534,
    longitude: -0.106,
    created_at: new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString()
  },
  {
    id: 'listing-8',
    provider_id: 'user-apex',
    title: '3-Bed Family Home in Richmond',
    description: 'Detached Edwardian family home overlooking Richmond Green. Three double bedrooms, large country kitchen, mature walled garden, and off-street parking. Outstanding schools within catchment. Richmond station 8 minutes\' walk.',
    price: 1850000,
    deposit: 0,
    address: '14 The Green, Richmond',
    borough: 'Richmond upon Thames',
    postcode: 'TW9 1PX',
    type: 'entire_flat',
    listing_purpose: 'sale',
    property_status: 'available',
    bedrooms: 3,
    bathrooms: 2,
    available_from: '2025-06-15',
    is_bills_included: false,
    amenities: ['Garden', 'Parking', 'Fireplace', 'Cellar', 'Outstanding Schools'],
    images: [
      'https://images.unsplash.com/photo-1600585154340-be6161a56a0c?auto=format&fit=crop&w=800&q=80',
      'https://images.unsplash.com/photo-1600566753086-00f18f6b0050?auto=format&fit=crop&w=800&q=80'
    ],
    is_verified: true,
    latitude: 51.461,
    longitude: -0.304,
    created_at: new Date(Date.now() - 12 * 24 * 60 * 60 * 1000).toISOString()
  },
  {
    id: 'listing-9',
    provider_id: 'user-prestige',
    title: 'Penthouse Studio in South Bank',
    description: 'Stunning penthouse studio with floor-to-ceiling views over the Thames and London Eye. Bespoke fitted furniture, limestone bathroom, and residents\' roof garden. Seconds from the Southbank Centre and Waterloo.',
    price_per_month: 1950,
    deposit: 1950,
    address: '22 Upper Ground, South Bank',
    borough: 'Lambeth',
    postcode: 'SE1 9PD',
    type: 'room',
    listing_purpose: 'rent',
    property_status: 'available',
    bedrooms: 1,
    bathrooms: 1,
    available_from: '2025-07-25',
    is_bills_included: true,
    amenities: ['Thames View', 'Roof Garden', 'Concierge', 'Furnished', 'Gym', 'City View'],
    images: [
      'https://images.unsplash.com/photo-1560185007-5f0bb1866cab?auto=format&fit=crop&w=800&q=80',
      'https://images.unsplash.com/photo-1540518614846-7eded433c457?auto=format&fit=crop&w=800&q=80'
    ],
    is_verified: true,
    latitude: 51.506,
    longitude: -0.115,
    created_at: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString()
  },
  {
    id: 'listing-10',
    provider_id: 'user-sarah',
    title: 'Garden Flat 1-Bed in Dulwich Village',
    description: 'Ground-floor flat in a handsome Victorian villa with direct access to a private south-facing garden. Newly fitted kitchen, wood burner, and original floorboards. Dulwich Picture Gallery and the village shops are a short stroll away.',
    price_per_month: 1750,
    deposit: 1750,
    address: '5 College Road, Dulwich',
    borough: 'Southwark',
    postcode: 'SE21 7BG',
    type: 'entire_flat',
    listing_purpose: 'rent',
    property_status: 'available',
    bedrooms: 1,
    bathrooms: 1,
    available_from: '2025-08-15',
    is_bills_included: false,
    amenities: ['Private Garden', 'Wood Burner', 'New Kitchen', 'Quiet Street', 'Parking'],
    images: [
      'https://images.unsplash.com/photo-1564013799919-ab600027ffc6?auto=format&fit=crop&w=800&q=80',
      'https://images.unsplash.com/photo-1583608205776-bfd35f0d9f83?auto=format&fit=crop&w=800&q=80'
    ],
    is_verified: true,
    latitude: 51.448,
    longitude: -0.085,
    created_at: new Date(Date.now() - 4 * 24 * 60 * 60 * 1000).toISOString()
  },
  {
    id: 'listing-11',
    provider_id: 'user-apex',
    title: 'Warehouse Conversion Loft in Hackney Wick',
    description: 'Vast open-plan live/work loft in a converted Victorian warehouse. Double-height ceilings, polished concrete floors, Crittall windows, and a mezzanine bedroom. Vibrant creative community, canalside cafes, and the Overground 5 minutes away.',
    price_per_month: 2800,
    deposit: 2800,
    address: 'Unit 3, White Post Lane, Hackney Wick',
    borough: 'Hackney',
    postcode: 'E9 5EN',
    type: 'entire_flat',
    listing_purpose: 'rent',
    property_status: 'available',
    bedrooms: 2,
    bathrooms: 1,
    available_from: '2025-07-10',
    is_bills_included: false,
    amenities: ['Loft', 'Mezzanine', 'Crittall Windows', 'Concrete Floors', 'Live/Work', 'Canalside'],
    images: [
      'https://images.unsplash.com/photo-1522708323590-d24dbb6b0267?auto=format&fit=crop&w=800&q=80',
      'https://images.unsplash.com/photo-1502005229762-fc1b2b812ca5?auto=format&fit=crop&w=800&q=80'
    ],
    is_verified: true,
    latitude: 51.543,
    longitude: -0.032,
    created_at: new Date(Date.now() - 9 * 24 * 60 * 60 * 1000).toISOString()
  },
  {
    id: 'listing-12',
    provider_id: 'user-prestige',
    title: '2-Bed Maisonette in Primrose Hill',
    description: 'Charming split-level maisonette on a coveted Primrose Hill crescent. Two double bedrooms, eat-in kitchen with bi-fold doors to a patio garden, and a bright reception room with period fireplace. The park and Camden Market are a short walk away.',
    price: 975000,
    deposit: 0,
    address: '33 Regent\'s Park Road, Primrose Hill',
    borough: 'Camden',
    postcode: 'NW1 7TL',
    type: 'entire_flat',
    listing_purpose: 'sale',
    property_status: 'available',
    bedrooms: 2,
    bathrooms: 1,
    available_from: '2025-06-30',
    is_bills_included: false,
    amenities: ['Patio Garden', 'Period Fireplace', 'Bi-fold Doors', 'Split-level', 'Eat-in Kitchen'],
    images: [
      'https://images.unsplash.com/photo-1600596542815-ffad4c1539a9?auto=format&fit=crop&w=800&q=80',
      'https://images.unsplash.com/photo-1600585154526-990dced4db0d?auto=format&fit=crop&w=800&q=80'
    ],
    is_verified: true,
    latitude: 51.540,
    longitude: -0.156,
    created_at: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString()
  },
  {
    id: 'listing-13',
    provider_id: 'user-sarah',
    title: 'Cozy Room in Kensal Rise Share',
    description: 'Warm and welcoming double room in a beautifully kept Victorian terrace. Sharing with two young professionals (designer and teacher). Large shared living room, modern kitchen, and a sun-trap back garden. Overground and bakeries within 3 minutes.',
    price_per_month: 850,
    deposit: 850,
    address: '26 Chamberlayne Road, Kensal Rise',
    borough: 'Brent',
    postcode: 'NW10 3JD',
    type: 'room',
    listing_purpose: 'rent',
    property_status: 'available',
    bedrooms: 3,
    bathrooms: 1,
    available_from: '2025-07-18',
    is_bills_included: true,
    amenities: ['Garden', 'Modern Kitchen', 'All Bills Included', 'Close to Transport', 'Friendly Housemates'],
    images: [
      'https://images.unsplash.com/photo-1598928506311-c55ded91a20c?auto=format&fit=crop&w=800&q=80',
      'https://images.unsplash.com/photo-1513694203232-719a280e022f?auto=format&fit=crop&w=800&q=80'
    ],
    is_verified: true,
    latitude: 51.531,
    longitude: -0.215,
    created_at: new Date(Date.now() - 11 * 24 * 60 * 60 * 1000).toISOString()
  }
];

const INITIAL_SERVICE_PROVIDERS: ServiceProvider[] = [
  // 1. Property Maintenance & Handyman Services
  {
    id: 'service-1',
    name: 'London Handyman Pro',
    description: 'Expert home repairs, furniture assembly, and general maintenance for London homes. 24/7 emergency call-out available.',
    category: 'property-maintenance',
    subcategories: ['Handyman', 'Repairs', 'Assembly', 'Emergency'],
    borough: 'Hackney',
    address: '123 Mare Street, London E8 3RH',
    phone: '+44 20 8123 4567',
    email: 'hello@londonhandyman.pro',
    website: 'https://londonhandyman.pro',
    is_verified: true,
    created_at: new Date().toISOString()
  },
  {
    id: 'service-1b',
    name: 'Mayfair Property Care',
    description: 'Premium property maintenance for high-end residences in Central London. Specialists in listed building upkeep.',
    category: 'property-maintenance',
    subcategories: ['Maintenance', 'Listed Buildings', 'Gutter Cleaning'],
    borough: 'Westminster',
    address: '22 Audley Street, Mayfair, W1K 2WW',
    phone: '+44 20 7935 1122',
    email: 'info@mayfairproperty.care',
    is_verified: true,
    created_at: new Date().toISOString()
  },
  // 2. Painters & Decorators
  {
    id: 'service-2',
    name: 'Elite Painters & Decorators',
    description: 'High-end interior and exterior painting and decorating services for premium London properties.',
    category: 'painters-decorators',
    subcategories: ['Painting', 'Decorating', 'Wallpapering', 'Faux Finishes'],
    borough: 'Kensington & Chelsea',
    address: '45 King\'s Road, Chelsea, SW3 4UD',
    phone: '+44 20 7987 6543',
    email: 'info@elitepainters.london',
    is_verified: true,
    created_at: new Date().toISOString()
  },
  // 3. Electricians
  {
    id: 'service-3',
    name: 'Swift Electricians Ltd',
    description: 'NICEIC-certified electrical installations, rewiring, fuseboard upgrades, and smart home electrical integration across London.',
    category: 'electricians',
    subcategories: ['Rewiring', 'Smart Home', 'Fuse Boards', 'Testing'],
    borough: 'Westminster',
    address: '14 Regency Street, London SW1P 4DD',
    phone: '+44 20 7222 3456',
    email: 'sparky@swiftelectric.co.uk',
    is_verified: true,
    created_at: new Date().toISOString()
  },
  // 4. Plumbing & Heating
  {
    id: 'service-4',
    name: 'Pimlico Plumbers',
    description: 'Central London\'s most trusted plumbing and heating engineers. Boiler servicing, underfloor heating, and bathroom installations.',
    category: 'plumbing-heating',
    subcategories: ['Plumbing', 'Boilers', 'Heating', 'Bathrooms'],
    borough: 'Westminster',
    address: '1 Sail Street, London SE11 6NQ',
    phone: '+44 20 7928 8888',
    email: 'info@pimlicoplumbers.com',
    website: 'https://pimlicoplumbers.com',
    is_verified: true,
    created_at: new Date().toISOString()
  },
  // 5. Legal & Notaries
  {
    id: 'service-5',
    name: 'Sterling Notary Services',
    description: 'Professional notary public and legal documentation services in the City of London. Apostille and document legalisation specialists.',
    category: 'legal-notaries',
    subcategories: ['Notary', 'Legal Docs', 'Apostille', 'Conveyancing'],
    borough: 'City of London',
    address: '10 St Paul\'s Churchyard, EC4M 8AL',
    phone: '+44 20 3456 7890',
    email: 'contact@sterlingnotary.co.uk',
    website: 'https://sterlingnotary.co.uk',
    is_verified: true,
    created_at: new Date().toISOString()
  },
  // 5b. Legal Eviction & Case Handling
  {
    id: 'service-5b',
    name: 'Landlord Action London',
    description: 'Section 21 and Section 8 eviction specialists. 24-hour notice preparation, accelerated possession claims, and court representation for London landlords.',
    category: 'legal-eviction',
    subcategories: ['Section 21', 'Section 8', 'Possession Claims', 'Court Representation'],
    borough: 'Islington',
    address: '145 City Road, London EC1V 1AZ',
    phone: '+44 20 7946 2101',
    email: 'info@landlordaction.london',
    website: 'https://landlordaction.london',
    is_verified: true,
    created_at: new Date().toISOString()
  },
  {
    id: 'service-5c',
    name: 'Tenant Defence Chambers',
    description: 'Specialist tenant solicitors for deposit protection disputes, illegal eviction defence, disrepair claims, and housing condition enforcement across Greater London.',
    category: 'legal-eviction',
    subcategories: ['Deposit Disputes', 'Illegal Eviction', 'Disrepair Claims', 'Tenant Defence'],
    borough: 'Southwark',
    address: '42 Borough High Street, London SE1 1XW',
    phone: '+44 20 7946 2102',
    email: 'help@tenantdefence.co.uk',
    website: 'https://tenantdefence.co.uk',
    is_verified: true,
    created_at: new Date().toISOString()
  },
  // 6. Banking & Mortgages
  {
    id: 'service-6',
    name: 'Barclays Premier Banking — Canary Wharf',
    description: 'Premium banking, wealth management, and bespoke mortgage advisory for high-net-worth London residents.',
    category: 'banking-mortgages',
    subcategories: ['Banking', 'Wealth Management', 'Mortgages', 'International'],
    borough: 'Tower Hamlets',
    address: '1 Churchill Place, Canary Wharf, E14 5HP',
    phone: '+44 20 7116 1000',
    email: 'premier.canarywharf@barclays.com',
    is_verified: true,
    created_at: new Date().toISOString()
  },
  {
    id: 'service-6b',
    name: 'L&C Mortgages — London Bridge',
    description: 'Fee-free mortgage brokers specialising in London property. Expert advice for first-time buyers, buy-to-let, and remortgaging.',
    category: 'banking-mortgages',
    subcategories: ['Mortgages', 'Buy-to-Let', 'Remortgaging', 'FTB'],
    borough: 'Southwark',
    address: '2 More London Place, SE1 2AP',
    phone: '+44 20 7403 4000',
    email: 'advice@landc.co.uk',
    is_verified: true,
    created_at: new Date().toISOString()
  },
  // 7. Insurance Agencies
  {
    id: 'service-7',
    name: 'Lloyd\'s Residential Cover',
    description: 'Specialist residential property insurance from Lloyd\'s of London. Tailored cover for high-value London homes and portfolios.',
    category: 'insurance',
    subcategories: ['Property Insurance', 'Contents', 'Landlord Cover', 'High-Value'],
    borough: 'City of London',
    address: '1 Lime Street, London EC3M 7HA',
    phone: '+44 20 7327 1000',
    email: 'residential.cover@lloyds.com',
    website: 'https://lloyds.com',
    is_verified: true,
    created_at: new Date().toISOString()
  },
  // 8. Physical Property Security
  {
    id: 'service-8',
    name: 'Mayfair Security Solutions',
    description: 'Elite manned guarding, access control, and residential security patrols for luxury London properties and gated communities.',
    category: 'property-security',
    subcategories: ['Manned Guarding', 'Access Control', 'Patrols', 'Concierge'],
    borough: 'Westminster',
    address: '15 Grosvenor Street, Mayfair, W1K 4QZ',
    phone: '+44 20 7499 8800',
    email: 'protect@mayfairsecurity.com',
    is_verified: true,
    created_at: new Date().toISOString()
  },
  // 9. Removals & Transport
  {
    id: 'service-9',
    name: 'London White Glove Removals',
    description: 'Specialist removals and storage for fine art, antiques, and luxury furniture. International relocation services available.',
    category: 'removals-transport',
    subcategories: ['Removals', 'Storage', 'Fine Art Packing', 'International'],
    borough: 'Islington',
    address: '88 Upper Street, London N1 0NP',
    phone: '+44 20 5678 9012',
    email: 'move@whitegloveremovals.london',
    is_verified: true,
    created_at: new Date().toISOString()
  },
  // 10. Home Surveillance & CCTV
  {
    id: 'service-10',
    name: 'SecureView Surveillance London',
    description: 'Advanced home CCTV systems, smart doorbells, and 24/7 remote monitoring solutions. NSI Gold-accredited installers.',
    category: 'surveillance-cctv',
    subcategories: ['CCTV', 'Smart Doorbells', 'Remote Monitoring', 'NSI Gold'],
    borough: 'Southwark',
    address: '25 The Shard, London Bridge Street, SE1 9SG',
    phone: '+44 20 9012 3456',
    email: 'secure@viewsurveillance.co.uk',
    is_verified: true,
    created_at: new Date().toISOString()
  },
  // 11. Child & Elderly Care
  {
    id: 'service-11',
    name: 'HomeCare Angels',
    description: 'Premium home care, companionship, and convalescent support for elderly and vulnerable residents across Greater London.',
    category: 'child-elderly-care',
    subcategories: ['Elderly Care', 'Companionship', 'Convalescent', 'Dementia'],
    borough: 'Greenwich',
    address: '5 Greenwich High Road, SE10 8NW',
    phone: '+44 20 6789 0123',
    email: 'care@homecareangels.co.uk',
    is_verified: true,
    created_at: new Date().toISOString()
  },
  {
    id: 'service-11b',
    name: 'Kensington Nannies & Childcare',
    description: 'Ofsted-registered nanny agency placing qualified childcare professionals with families across prime Central London.',
    category: 'child-elderly-care',
    subcategories: ['Nannies', 'Childcare', 'Ofsted', 'Maternity'],
    borough: 'Kensington & Chelsea',
    address: '32 Kensington Church Street, W8 4HA',
    phone: '+44 20 7938 2200',
    email: 'hello@kensingtonnannies.co.uk',
    is_verified: true,
    created_at: new Date().toISOString()
  },
  // 12. Cleaning Services
  {
    id: 'service-12',
    name: 'Sparkle Clean London',
    description: 'Eco-friendly premium cleaning services for luxury flats and residences. End-of-tenancy deep-clean specialists.',
    category: 'cleaning',
    subcategories: ['Deep Clean', 'End-of-Tenancy', 'Eco-friendly', 'Regular'],
    borough: 'Camden',
    address: '15 Parkway, Camden Town, NW1 7PG',
    phone: '+44 20 4321 0987',
    email: 'sparkle@cleanlondon.com',
    is_verified: true,
    created_at: new Date().toISOString()
  },
  // 13. Architecture & Planning
  {
    id: 'service-13',
    name: 'Foster & Partners Residential',
    description: 'RIBA-chartered architectural practice specialising in premium residential extensions, basements, and new-build homes across London.',
    category: 'architecture-planning',
    subcategories: ['Extensions', 'Basements', 'New Build', 'Planning'],
    borough: 'Wandsworth',
    address: 'Battersea Park Road, London SW11 4BE',
    phone: '+44 20 7738 0455',
    email: 'residential@fosterandpartners.com',
    website: 'https://fosterandpartners.com',
    is_verified: true,
    created_at: new Date().toISOString()
  },
  // 14. Interior Design
  {
    id: 'service-14',
    name: 'Kelly Hoppen Interiors',
    description: 'Award-winning interior design studio creating bespoke luxury residential interiors for London\'s most discerning homeowners.',
    category: 'interior-design',
    subcategories: ['Residential', 'Bespoke', 'Luxury', 'Turnkey'],
    borough: 'Kensington & Chelsea',
    address: '2 Michael Road, Chelsea, SW6 2AD',
    phone: '+44 20 7471 3350',
    email: 'hello@kellyhoppeninteriors.com',
    is_verified: true,
    created_at: new Date().toISOString()
  },
  // 15. Landscape Gardening
  {
    id: 'service-15',
    name: 'Chelsea Garden Design',
    description: 'RHS Chelsea Flower Show medal-winning landscape architects. Bespoke garden and terrace design for London properties.',
    category: 'landscape-gardening',
    subcategories: ['Garden Design', 'Terrace', 'Maintenance', 'RHS'],
    borough: 'Kensington & Chelsea',
    address: '88 Fulham Road, Chelsea, SW3 6HR',
    phone: '+44 20 7584 3000',
    email: 'design@chelseagardens.com',
    is_verified: true,
    created_at: new Date().toISOString()
  },
  // 16. Surveying & Valuations
  {
    id: 'service-16',
    name: 'Savills Surveying — Sloane Street',
    description: 'RICS-certified chartered surveyors providing building surveys, valuations, and home-buyer reports for premium London property.',
    category: 'surveying-valuations',
    subcategories: ['Building Survey', 'Valuation', 'Home-Buyer Report', 'RICS'],
    borough: 'Kensington & Chelsea',
    address: '139 Sloane Street, London SW1X 9AY',
    phone: '+44 20 7730 0822',
    email: 'surveys@savills.com',
    website: 'https://savills.com',
    is_verified: true,
    created_at: new Date().toISOString()
  },
  // 17. Locksmith Services
  {
    id: 'service-17',
    name: 'Sloane Square Locksmiths',
    description: '24/7 emergency locksmith service covering Central London. Smart lock installation, key cutting, and security upgrades.',
    category: 'locksmiths',
    subcategories: ['Emergency', 'Smart Locks', 'Key Cutting', 'Safe Opening'],
    borough: 'Kensington & Chelsea',
    address: '4 Sloane Square, London SW1W 8EE',
    phone: '+44 20 7730 9999',
    email: 'help@sloanesquarelocks.co.uk',
    is_verified: true,
    created_at: new Date().toISOString()
  },
  // 18. Waste Removal
  {
    id: 'service-18',
    name: 'ClearWaste London',
    description: 'Licensed waste clearance, skip hire, and eco-friendly recycling for residential projects across Greater London.',
    category: 'waste-removal',
    subcategories: ['Clearance', 'Skip Hire', 'Recycling', 'Licensed'],
    borough: 'Haringey',
    address: '12 Wood Green, London N22 6YA',
    phone: '+44 20 8888 4567',
    email: 'clear@wastefree.london',
    is_verified: true,
    created_at: new Date().toISOString()
  },
  {
    id: 'service-18b',
    name: 'EcoSkip South London',
    description: 'Sustainable waste management and skip hire for south London residential renovations and garden clearances.',
    category: 'waste-removal',
    subcategories: ['Skip Hire', 'Garden Waste', 'Renovation', 'Eco'],
    borough: 'Southwark',
    address: '45 Old Kent Road, London SE1 5AN',
    phone: '+44 20 7740 3322',
    email: 'book@ecoskip.london',
    is_verified: false,
    created_at: new Date().toISOString()
  },
  // 19. Independent Estate Agent
  {
    id: 'service-19',
    name: 'Sterling Independent Estate Agents',
    description: 'Trusted independent estate agency offering expert property valuations, buying and selling consultations, and honest structural advice across Greater London.',
    category: 'independent-estate-agent',
    subcategories: ['Valuations', 'Sales', 'Consultations', 'Surveys'],
    borough: 'Westminster',
    address: '72 Victoria Street, London SW1E 6SQ',
    phone: '+44 20 7932 4455',
    email: 'info@sterling-estates.co.uk',
    website: 'https://sterling-estates.co.uk',
    is_verified: true,
    created_at: new Date().toISOString()
  },
  {
    id: 'service-19b',
    name: 'Clapham Property Consultants',
    description: 'Boutique estate agency providing independent valuations, property search services, and honest buying/selling advice for south London homes.',
    category: 'independent-estate-agent',
    subcategories: ['Valuations', 'Buying Agent', 'Selling', 'Consultations'],
    borough: 'Lambeth',
    address: '14 Clapham High Street, London SW4 7UT',
    phone: '+44 20 7622 9988',
    email: 'hello@claphamproperty.co.uk',
    is_verified: true,
    created_at: new Date().toISOString()
  }
];

const INITIAL_REQUESTS: ViewingRequest[] = [
  {
    id: 'req-1',
    listing_id: 'listing-1',
    seeker_id: 'user-seeker',
    seeker_name: 'Alex Mercer',
    seeker_email: 'alex.flatseeker@gmail.com',
    seeker_phone: '+44 7700 900543',
    preferred_date: '2025-06-20',
    preferred_time: '14:30',
    message: 'Hello, I am a tech consultant moving to London from New York. Your knightsbridge room looks absolutely stunning. I would love to schedule a viewing!',
    status: 'pending',
    created_at: new Date(Date.now() - 1 * 24 * 60 * 60 * 1000).toISOString()
  }
];

// Initialize database in localStorage
const loadFromStorage = <T>(key: string, defaults: T): T => {
  if (typeof window === 'undefined') return defaults;
  const data = localStorage.getItem(`londonflat_${key}`);
  if (!data) {
    localStorage.setItem(`londonflat_${key}`, JSON.stringify(defaults));
    return defaults;
  }
  return JSON.parse(data);
};

const saveToStorage = <T>(key: string, value: T): void => {
  if (typeof window === 'undefined') return;
  localStorage.setItem(`londonflat_${key}`, JSON.stringify(value));
};

export class MockDatabase implements Database {
  private users: UserProfile[] = [];
  private agencies: AgencyDetails[] = [];
  private listings: PropertyListing[] = [];
  private requests: ViewingRequest[] = [];
  private serviceProviders: ServiceProvider[] = [];
  private currentUser: UserProfile | null = null;
  private feedUrls: Record<string, string> = {};
  private pushSubscriptions: any[] = [];
  private agencyFeeds: AgencyFeed[] = [];
  private feedListings: FeedListing[] = [];

  constructor() {
    if (typeof window !== 'undefined') {
      this.users = loadFromStorage('users', INITIAL_USERS);
      this.agencies = loadFromStorage('agencies', INITIAL_AGENCIES);
      this.listings = loadFromStorage('listings', INITIAL_LISTINGS);
      this.requests = loadFromStorage('requests', INITIAL_REQUESTS);
      this.serviceProviders = loadFromStorage('service_providers', INITIAL_SERVICE_PROVIDERS);
      this.pushSubscriptions = loadFromStorage('push_subscriptions', []);
      
      // Ensure admin user is always present (localStorage may have stale data)
      if (!this.users.find(u => u.id === 'user-admin')) {
        const adminUser = INITIAL_USERS.find(u => u.id === 'user-admin');
        if (adminUser) {
          this.users.unshift(adminUser);
          saveToStorage('users', this.users);
        }
      }
      
      const loggedIn = localStorage.getItem('londonflat_current_user');
      if (loggedIn) {
        this.currentUser = JSON.parse(loggedIn);
      }
    } else {
      this.users = INITIAL_USERS;
      this.agencies = INITIAL_AGENCIES;
      this.listings = INITIAL_LISTINGS;
      this.requests = INITIAL_REQUESTS;
      this.serviceProviders = INITIAL_SERVICE_PROVIDERS;
    }
  }

  // --- Auth APIs ---
  async getCurrentUser() {
    return this.currentUser;
  }

  async login(email: string, _password?: string): Promise<UserProfile | null> {
    const user = this.users.find(u => u.email.toLowerCase() === email.toLowerCase());
    if (user) {
      this.currentUser = user;
      if (typeof window !== 'undefined') {
        localStorage.setItem('londonflat_current_user', JSON.stringify(user));
      }
      return user;
    }
    return null;
  }

  async logout() {
    this.currentUser = null;
    if (typeof window !== 'undefined') {
      localStorage.removeItem('londonflat_current_user');
    }
  }

  async registerUser(fullName: string, email: string, role: UserRole, phone?: string): Promise<UserProfile> {
    // Check duplicate
    const existing = this.users.find(u => u.email.toLowerCase() === email.toLowerCase());
    if (existing) {
      throw new Error('User with this email already exists.');
    }

    const newUser: UserProfile = {
      id: `user-${generateId()}`,
      email,
      full_name: fullName,
      role,
      phone,
      avatar_url: `https://api.dicebear.com/7.x/initials/svg?seed=${encodeURIComponent(fullName)}`,
      created_at: new Date().toISOString()
    };

    this.users.push(newUser);
    saveToStorage('users', this.users);

    this.currentUser = newUser;
    if (typeof window !== 'undefined') {
      localStorage.setItem('londonflat_current_user', JSON.stringify(newUser));
    }

    return newUser;
  }

  async registerAgency(userId: string, companyName: string, licenseNumber: string, phone: string, officeAddress: string, website?: string): Promise<AgencyDetails> {
    const newAgency: AgencyDetails = {
      id: `agency-${generateId()}`,
      user_id: userId,
      company_name: companyName,
      logo_url: `https://api.dicebear.com/7.x/identicon/svg?seed=${encodeURIComponent(companyName)}`,
      license_number: licenseNumber,
      phone,
      office_address: officeAddress,
      website,
      created_at: new Date().toISOString(),
      is_verified: true // Auto-verified for premium feel in mock environment
    };

    this.agencies.push(newAgency);
    saveToStorage('agencies', this.agencies);
    return newAgency;
  }

  async getAgencyByUserId(userId: string): Promise<AgencyDetails | undefined> {
    return this.agencies.find(a => a.user_id === userId);
  }

  // --- Property Listing APIs ---
  async getListings(): Promise<PropertyListing[]> {
    return [...this.listings].sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
  }

  async getListingById(id: string): Promise<PropertyListing | undefined> {
    return this.listings.find(l => l.id === id);
  }

  async getProviderByListingId(providerId: string): Promise<{ name: string; avatar?: string; agencyName?: string; phone?: string; type: 'agency' | 'landlord' }> {
    const user = this.users.find(u => u.id === providerId);
    if (!user) {
      return { name: 'Unknown Landlord', type: 'landlord' };
    }

    if (user.role === 'agency') {
      const agency = this.agencies.find(a => a.user_id === providerId);
      return {
        name: user.full_name,
        avatar: user.avatar_url,
        agencyName: agency?.company_name || 'Premium Agency Partner',
        phone: agency?.phone || user.phone,
        type: 'agency'
      };
    }

    return {
      name: user.full_name,
      avatar: user.avatar_url,
      phone: user.phone,
      type: 'landlord'
    };
  }

  async createListing(listingData: Omit<PropertyListing, 'id' | 'is_verified' | 'created_at'>): Promise<PropertyListing> {
    const newListing: PropertyListing = {
      ...listingData,
      id: `listing-${generateId()}`,
      is_verified: false, // Default to false, can be upgraded via fee
      created_at: new Date().toISOString()
    };

    this.listings.push(newListing);
    saveToStorage('listings', this.listings);
    return newListing;
  }

  async verifyListing(id: string) {
    const listing = this.listings.find(l => l.id === id);
    if (listing) {
      listing.is_verified = true;
      saveToStorage('listings', this.listings);
    }
  }

  async deleteListing(id: string) {
    this.listings = this.listings.filter(l => l.id !== id);
    saveToStorage('listings', this.listings);
  }

  // --- Service Provider APIs ---
  async getServiceProviders(): Promise<ServiceProvider[]> {
    return this.serviceProviders;
  }

  async getServiceProvidersByCategory(category: ServiceCategory): Promise<ServiceProvider[]> {
    return this.serviceProviders.filter(s => s.category === category);
  }

  async getServiceProvidersByBorough(borough: string): Promise<ServiceProvider[]> {
    return this.serviceProviders.filter(s => s.borough.toLowerCase() === borough.toLowerCase());
  }

  // --- Viewing Request APIs ---
  async getViewingRequests(): Promise<ViewingRequest[]> {
    return this.requests;
  }

  async createViewingRequest(requestData: Omit<ViewingRequest, 'id' | 'status' | 'created_at'>): Promise<ViewingRequest> {
    const newRequest: ViewingRequest = {
      ...requestData,
      id: `req-${generateId()}`,
      status: 'pending',
      created_at: new Date().toISOString()
    };

    this.requests.push(newRequest);
    saveToStorage('requests', this.requests);
    return newRequest;
  }

  async updateViewingRequestStatus(id: string, status: RequestStatus): Promise<void> {
    const req = this.requests.find(r => r.id === id);
    if (req) {
      req.status = status;
      saveToStorage('requests', this.requests);
    }
  }

  async getViewingRequestsForProvider(providerId: string): Promise<(ViewingRequest & { propertyTitle: string })[]> {
    // 1. Find all properties owned by this provider
    const providerListingIds = this.listings
      .filter(l => l.provider_id === providerId)
      .map(l => l.id);

    // 2. Filter requests belonging to these properties
    return this.requests
      .filter(r => providerListingIds.includes(r.listing_id))
      .map(r => {
        const listing = this.listings.find(l => l.id === r.listing_id);
        return {
          ...r,
          propertyTitle: listing?.title || 'Unknown Property'
        };
      })
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
  }

  async getViewingRequestsForSeeker(seekerId: string): Promise<(ViewingRequest & { propertyTitle: string; propertyImage: string; borough: string; price: number })[]> {
    return this.requests
      .filter(r => r.seeker_id === seekerId)
      .map(r => {
        const listing = this.listings.find(l => l.id === r.listing_id);
        return {
          ...r,
          propertyTitle: listing?.title || 'Unknown Property',
          propertyImage: listing?.images[0] || '',
          borough: listing?.borough || '',
          price: listing?.listing_purpose === 'sale' ? (listing?.price || 0) : (listing?.price_per_month || 0)
        };
      })
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
  }

  // --- Admin Panel Methods ---
  async getAllUsers(): Promise<UserProfile[]> {
    return this.users;
  }

  async getAllAgencies(): Promise<(AgencyDetails & { feed_url?: string; sync_status?: string })[]> {
    return this.agencies.map(a => ({
      ...a,
      feed_url: this.feedUrls[a.id] || '',
      sync_status: this.feedUrls[a.id] ? 'active' : 'inactive'
    }));
  }

  async blockUser(userId: string): Promise<void> {
    this.users = this.users.filter(u => u.id !== userId);
    this.listings = this.listings.filter(l => l.provider_id !== userId);
    this.requests = this.requests.filter(r => r.seeker_id !== userId);
    this.serviceProviders = this.serviceProviders.filter(s => s.id !== userId);
    saveToStorage('users', this.users);
    saveToStorage('listings', this.listings);
    saveToStorage('requests', this.requests);
    saveToStorage('service_providers', this.serviceProviders);
  }

  async deleteUserListings(userId: string): Promise<void> {
    this.listings = this.listings.filter(l => l.provider_id !== userId);
    saveToStorage('listings', this.listings);
  }

  async updateAgencyFeedUrl(agencyId: string, feedUrl: string): Promise<void> {
    this.feedUrls[agencyId] = feedUrl;
  }

  async importAgencyListings(agencyId: string): Promise<{ imported: number; failed: number }> {
    const feedUrl = this.feedUrls[agencyId];
    if (!feedUrl) return { imported: 0, failed: 0 };

    const agency = this.agencies.find(a => a.id === agencyId);
    if (!agency) return { imported: 0, failed: 0 };

    const { cleanUrl, apiKey } = parseFeedUrl(feedUrl);
    if (!apiKey) {
      console.error('Feed URL missing api_key parameter');
      return { imported: 0, failed: 0 };
    }

    const { properties, result } = await parseAndValidateFeed(cleanUrl, apiKey);
    if (properties.length === 0) return { imported: 0, failed: result.failed };

    let inserted = 0;
    for (const property of properties) {
      try {
        const listing = await this.createListing(transformProperty(property, agency.user_id));
        listing.is_verified = true;
        this.listings.push(listing);
        inserted++;
      } catch (err: any) {
        result.failed++;
        result.errors.push(`Insert failed for "${property.title}": ${err.message}`);
      }
    }

    saveToStorage('listings', this.listings);
    return { imported: inserted, failed: result.failed };
  }

  // Push Notifications

  async savePushSubscription(subscription: any): Promise<void> {
    // Avoid duplicates by endpoint
    const existing = this.pushSubscriptions.findIndex(
      (s) => s.endpoint === subscription.endpoint
    );
    if (existing >= 0) {
      this.pushSubscriptions[existing] = subscription;
    } else {
      this.pushSubscriptions.push(subscription);
    }
    saveToStorage('push_subscriptions', this.pushSubscriptions);
  }

  async getPushSubscriptions(): Promise<any[]> {
    return this.pushSubscriptions;
  }

  // Feed Ingestion Engine
  async registerAgencyFeed(feed: Omit<AgencyFeed, 'id' | 'last_sync_at' | 'created_at'>): Promise<AgencyFeed> {
    const newFeed: AgencyFeed = {
      id: generateId(),
      ...feed,
      last_sync_at: null,
      created_at: new Date().toISOString(),
    };
    this.agencyFeeds.push(newFeed);
    return newFeed;
  }

  async getAgencyFeeds(): Promise<AgencyFeed[]> {
    return this.agencyFeeds;
  }

  async getAgencyFeedById(id: string): Promise<AgencyFeed | undefined> {
    return this.agencyFeeds.find(f => f.id === id);
  }

  async updateAgencyFeedSync(id: string, lastSyncAt: string): Promise<void> {
    const feed = this.agencyFeeds.find(f => f.id === id);
    if (feed) {
      feed.last_sync_at = lastSyncAt;
    }
  }

  async upsertFeedListings(agencyId: string, listings: Omit<FeedListing, 'id' | 'created_at'>[]): Promise<FeedImportResult> {
    const result: FeedImportResult = { imported: 0, failed: 0, errors: [] };
    for (const listing of listings) {
      try {
        const existing = this.feedListings.findIndex(
          fl => fl.agency_id === agencyId && fl.external_id === listing.external_id
        );
        if (existing >= 0) {
          this.feedListings[existing] = {
            ...listing,
            id: this.feedListings[existing].id,
            created_at: this.feedListings[existing].created_at,
            last_synced_at: new Date().toISOString(),
          };
        } else {
          this.feedListings.push({
            ...listing,
            id: generateId(),
            created_at: new Date().toISOString(),
            last_synced_at: new Date().toISOString(),
          });
        }
        result.imported++;
      } catch (err: any) {
        result.failed++;
        result.errors.push(`Failed to upsert listing ${listing.external_id}: ${err.message}`);
      }
    }
    saveToStorage('feed_listings', this.feedListings);
    return result;
  }

  async getFeedListingsByAgency(agencyId: string): Promise<FeedListing[]> {
    return this.feedListings.filter(fl => fl.agency_id === agencyId);
  }

  async deactivateStaleFeedListings(agencyId: string, activeExternalIds: string[]): Promise<number> {
    let count = 0;
    for (const fl of this.feedListings) {
      if (fl.agency_id === agencyId && !activeExternalIds.includes(fl.external_id) && fl.status === 'available') {
        fl.status = 'rented';
        count++;
      }
    }
    saveToStorage('feed_listings', this.feedListings);
    return count;
  }
}

// Export a single database instance
export const db = new MockDatabase();
export default db;
