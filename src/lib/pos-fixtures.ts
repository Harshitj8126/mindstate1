// ─── POS connector fixtures (realistic Indian business data) ─────────────────
// Sample CSV/JSON exports that simulate what each POS system's API would return
// in production. Used by `pos-connectors.ts` when no live connection config
// (file path / URL / API key) is supplied — i.e. the simulated sync path.

// ─── Tally (TallyPrime) export ───────────────────────────────────────────────
// In production, Tally exposes inventory via ODBC or the XML API (`<Data><TallyRequest>`).
// The export below mimics the columns returned by the Tally ODBC "StockItems" view.
export const TALLY_EXPORT_CSV = `Name,SKU,Category,Opening,InStock,Unit,Rate,StandardCost,Parent,HSN
Aashirvaad Atta 5kg,TL-ATA-5KG,Grains,40,28,pouch,285,260,Grains,1101
Tata Salt 1kg,TL-SALT-1KG,Groceries,80,52,pack,28,22,Groceries,2501
Fortune Sunflower Oil 1L,TL-OIL-1L,Edible Oil,35,18,litre,145,132,Edible Oil,1511
Aashirvaad Select Atta 10kg,TL-ATA-10KG,Grains,12,7,pack,565,520,Grains,1101
Tata Sampann Toor Dal 1kg,TL-DAL-1KG,Pulses,30,12,pack,135,118,Pulses,0713
Basmati Rice 5kg India Gate,TL-RICE-5KG,Grains,25,15,pack,525,495,Grains,1006
Surf Excel Easy Wash 1kg,TL-SURF-1KG,Detergents,40,4,pack,135,125,Detergents,3402
Harpic Power Plus 1L,TL-HARP-1L,Cleaners,28,14,bottle,99,88,Cleaners,3305
Colgate Strong Teeth 200g,TL-COLG-200,Personal Care,60,8,pack,85,78,Personal Care,3306
Parle-G Biscuit 800g,TL-PARLE-800,Biscuits,100,42,pack,50,42,Biscuits,1905
Maggi 2-Min Noodles 70g,TL-MAGGI-70,Snacks,150,0,pack,14,11,Snacks,1902
Amul Taaza Milk 500ml,TL-AMUL-500,Dairy,60,8,pouch,25,22,Dairy,0401
Britannia Bread 400g,TL-BRIT-400,Bakery,20,2,pack,40,32,Bakery,1905`

// ─── Petpooja (restaurant POS) export ────────────────────────────────────────
// Petpooja's REST API returns a menu tree with categories + items + sold-out flag.
// The JSON below mirrors the shape returned by `GET /apis/v1/menu` (paginated).
export const PETPOOJA_MENU_JSON = `[
  {"item_id":"PP-001","name":"Paneer Butter Masala","category":"Main Course","price":240,"is_veg":true,"sold_out":false,"is_jain":false,"description":"Cottage cheese cubes in rich tomato gravy","prep_time":15,"tax_rate":5},
  {"item_id":"PP-002","name":"Chicken Tikka Masala","category":"Main Course","price":320,"is_veg":false,"sold_out":false,"is_jain":false,"description":"Char-grilled chicken in creamy gravy","prep_time":20,"tax_rate":5},
  {"item_id":"PP-003","name":"Veg Hakka Noodles","category":"Indo-Chinese","price":180,"is_veg":true,"sold_out":false,"is_jain":false,"description":"Stir-fried noodles with crunchy veggies","prep_time":12,"tax_rate":5},
  {"item_id":"PP-004","name":"Chicken Chilli Dry","category":"Indo-Chinese","price":260,"is_veg":false,"sold_out":true,"is_jain":false,"description":"Spicy chicken with peppers and onions","prep_time":18,"tax_rate":5},
  {"item_id":"PP-005","name":"Masala Dosa","category":"South Indian","price":120,"is_veg":true,"sold_out":false,"is_jain":false,"description":"Crispy rice crepe with potato masala","prep_time":10,"tax_rate":5},
  {"item_id":"PP-006","name":"Idli Sambar (3 pcs)","category":"South Indian","price":80,"is_veg":true,"sold_out":false,"is_jain":false,"description":"Steamed rice cakes with lentil sambar","prep_time":8,"tax_rate":5},
  {"item_id":"PP-007","name":"Garlic Naan","category":"Breads","price":55,"is_veg":true,"sold_out":false,"is_jain":false,"description":"Tandoor-baked naan with garlic and butter","prep_time":5,"tax_rate":5},
  {"item_id":"PP-008","name":"Tandoori Roti","category":"Breads","price":30,"is_veg":true,"sold_out":false,"is_jain":true,"description":"Whole-wheat flatbread from the tandoor","prep_time":4,"tax_rate":5},
  {"item_id":"PP-009","name":"Gulab Jamun (2 pcs)","category":"Desserts","price":70,"is_veg":true,"sold_out":false,"is_jain":false,"description":"Milk-solid dumplings in rose-sugar syrup","prep_time":6,"tax_rate":5},
  {"item_id":"PP-010","name":"Masala Chai","category":"Beverages","price":35,"is_veg":true,"sold_out":false,"is_jain":false,"description":"Indian spiced tea with milk","prep_time":3,"tax_rate":5},
  {"item_id":"PP-011","name":"Butter Chicken Biryani","category":"Biryani","price":280,"is_veg":false,"sold_out":true,"is_jain":false,"description":"Long-grain rice layered with butter chicken curry","prep_time":25,"tax_rate":5},
  {"item_id":"PP-012","name":"Veg Dum Biryani","category":"Biryani","price":220,"is_veg":true,"sold_out":false,"is_jain":true,"description":"Fragrant rice with seasonal vegetables","prep_time":22,"tax_rate":5}
]`

// ─── Vyapar (small-business inventory) export ────────────────────────────────
// Vyapar's REST API (after OAuth) returns JSON items with quantity tracking.
// The CSV below mirrors a Vyapar stock summary export (Item Master).
export const VYAPAR_EXPORT_CSV = `ItemName,ItemCode,Category,HSNCode,Unit,OpeningStock,AvailableStock,SalesPrice,PurchasePrice,GSTRate,TaxType
Steel Wiper,VYP-HW-001,Hardware,8212,piece,50,32,120,88,18,Intra-State
Plastic Bucket 15L,VYP-HW-002,Hardware,3923,piece,80,58,180,150,18,Intra-State
LED Bulb 12W,VYP-ELC-001,Electrical,8539,piece,120,84,75,55,18,Intra-State
Extension Box 4 socket,VYP-ELC-002,Electrical,8536,piece,40,12,280,225,18,Intra-State
PVC Pipe 4 inch,VYP-PLB-001,Plumbing,3917,meter,200,160,95,78,18,Intra-State
Brass Tap,VYP-PLB-002,Plumbing,8481,piece,30,4,450,380,18,Intra-State
Cello Pen Blue,VYP-STA-001,Stationery,9610,piece,300,168,12,7,18,Intra-State
Notebook 200 pages,VYP-STA-002,Stationery,4820,piece,150,140,55,42,12,Intra-State
A4 Paper Ream,VYP-STA-003,Stationery,4820,ream,25,9,285,250,12,Intra-State
Cleaning Cloth,VYP-CLN-001,Cleaning,6301,piece,100,72,40,28,5,Intra-State
Floor Cleaner 1L,VYP-CLN-002,Cleaning,3402,bottle,60,8,99,72,18,Intra-State
Steel Glass,VYP-HW-003,Hardware,7323,piece,80,45,75,55,18,Intra-State`

// ─── Marg ERP (pharmacy / FMCG) export ───────────────────────────────────────
// Marg's export is CSV-friendly with batch tracking + expiry + HSN — fields a
// pharmacy needs for stock queries. Mirrors "Marg Inventory Master" export.
export const MARG_EXPORT_CSV = `ProductName,ProductCode,Category,GenericName,Manufacturer,Batch,HSNCode,Unit,MRP,PurchaseRate,Stock,ReorderLevel,ExpiryDate,Schedule,IsAvailable
Crocin 500mg Tablet (15s),MARG-CRO-500,Pain Relief,Paracetamol,GSK Pharma,CRO500A21,3004,strip,35,28,124,30,2027-08,Cold-C,1
Dolo 650mg Tablet (15s),MARG-DOLO-650,Pain Relief,Paracetamol,Micro Labs,DOLO650B22,3004,strip,32,26,82,30,2027-06,Cold-C,1
Azithromycin 500mg (5s),MARG-AZI-500,Antibiotics,Azithromycin,Pfizer,AZI500C20,3004,strip,78,65,38,15,2026-11,H,1
Augmentin 625 (6s),MARG-AUG-625,Antibiotics,Amoxycillin+Clav,GSK Pharma,AUG625D21,3004,strip,175,148,12,15,2026-09,H,1
Pantop 40mg (15s),MARG-PANT-40,Gastric,Pantoprazole,Alkem,PANT40E20,3004,strip,85,68,56,25,2027-02,H,1
Glycomet 500 (20s),MARG-GLY-500,Diabetes,Metformin,USV,GLY500F21,3004,strip,62,52,30,20,2027-04,H,1
Cetaphil Cleanser 250ml,MARG-CET-250,Dermatology,Cetaphil,Galderma,CET250G22,3402,bottle,575,510,9,5,2028-01,OTC,1
Volini Spray 60ml,MARG-VOL-60,Pain Relief,Diclofenac,Sun Pharma,VOL60H20,3004,bottle,165,138,22,12,2027-08,Cold-C,1
Shelcal 500 (15s),MARG-SHEL-15,Vitamins,Calcium+VitD3,Torrent,SHEL15I21,3006,strip,125,98,48,25,2027-12,OTC,1
Benadryl Cough Syrup 100ml,MARG-BEN-100,Cold & Cough,Diphenhydramine,Johnson & Johnson,BEN100J20,3004,bottle,118,98,14,10,2026-10,H,1
Ecosprin 75 (15s),MARG-ECO-75,Cardiac,Aspirin,USV,ECO75K20,3004,strip,18,12,68,30,2028-03,H,1
Vitamin C 500 (15s),MARG-VITC-500,Vitamins,Ascorbic Acid,Limcee,VITC500L21,3006,strip,42,28,96,40,2028-06,OTC,1`

// ─── Fixture resolver (per POS type) ──────────────────────────────────────────
export type FixtureFormat = "csv" | "json"

export interface PosFixture {
  posType: string
  format: FixtureFormat
  data: string
}

/** Returns the canned fixture for a given POS type. Production code would
 *  replace this with a live API call (Tally XML request, Petpooja REST, etc.). */
export function getPosFixture(posType: string): PosFixture | null {
  switch (posType) {
    case "tally":
      return { posType, format: "csv", data: TALLY_EXPORT_CSV }
    case "petpooja":
      return { posType, format: "json", data: PETPOOJA_MENU_JSON }
    case "vyapar":
      return { posType, format: "csv", data: VYAPAR_EXPORT_CSV }
    case "marg":
      return { posType, format: "csv", data: MARG_EXPORT_CSV }
    default:
      return null
  }
}
