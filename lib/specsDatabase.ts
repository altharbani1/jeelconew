import { SpecsDatabase } from '../types';

export const SPEC_KEYS = ['elevatorType', 'capacity', 'speed', 'stops', 'driveType', 'controlSystem', 'powerSupply', 'cabin', 'doors', 'externalDoors', 'machineRoom', 'rails', 'ropes', 'safety', 'emergency'] as const;

export function normalizeSpecsDatabase(value: unknown): SpecsDatabase {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
    const source = value as Record<string, unknown>;
    const result: SpecsDatabase = {};
    for (const key of SPEC_KEYS) {
        if (!(key in source)) continue;
        const options = Array.isArray(source[key]) ? source[key].flat(Infinity) : [source[key]];
        result[key] = [...new Set(options.filter((item): item is string => typeof item === 'string').map(item => item.trim()).filter(Boolean))];
    }
    return result;
}

export const DEFAULT_SPECS_DB: SpecsDatabase = {
  elevatorType: ['مصعد ركاب (Passenger)', 'مصعد بضائع (Freight)', 'مصعد طعام (Dumbwaiter)', 'مصعد بانوراما (Panoramic)', 'مصعد منزلي (Home Lift)'],
  capacity: ['320 كجم - 4 أشخاص', '450 كجم - 6 أشخاص', '630 كجم - 8 أشخاص', '800 كجم - 10 أشخاص', '1000 كجم - 13 شخص', '1250 كجم - 16 شخص'],
  speed: ['0.5 متر/ثانية', '1.0 متر/ثانية', '1.6 متر/ثانية', '2.0 متر/ثانية', '2.5 متر/ثانية'],
  stops: ['محطة واحدة', '2 وقفات / 2 فتحات', '3 وقفات / 3 فتحات', '4 وقفات / 4 فتحات', '5 وقفات / 5 فتحات', '6 وقفات / 6 فتحات', '7 وقفات / 7 فتحات', '8 وقفات / 8 فتحات'],
  driveType: ['Gearless Machine (Montanari Italy)', 'Gearless Machine (Sicor Italy)', 'Geared Machine (Alberto Sassi)', 'Geared Machine (Torin Drive)', 'Hydraulic System', 'FUJI Gearless Machine'],
  controlSystem: ['Microprocessor Full Collective (VVVF Close Loop)', 'Simplex Collective', 'Duplex Group Control', 'Monarch Nice 3000+', 'Step Control System'],
  powerSupply: ['3 Phase, 380V, 60Hz', '3 Phase, 220V, 60Hz', 'Single Phase, 220V, 60Hz'],
  cabin: ['ستانلس ستيل مع ديكورات ليزر ومرايا', 'ستانلس ستيل ذهبي (Ti-Gold)', 'بانوراما زجاجي كامل', 'تشطيب خشبي فاخر'],
  doors: ['أوتوماتيكية بالكامل (Center Opening)', 'أوتوماتيكية بالكامل (Telescopic)', 'نصف أوتوماتيك (Semi-Auto)', 'أبواب يدوية (Manual)', 'أبواب سيلكوم إيطالي فل أوتوماتيك'],
  externalDoors: ['أوتوماتيكية بالكامل (Center Opening)', 'أوتوماتيكية بالكامل (Telescopic)', 'نصف أوتوماتيك (Semi-Auto)', 'أبواب يدوية (Manual)', 'أبواب سيلكوم إيطالي فل أوتوماتيك'],
  machineRoom: ['غرفة ماكينة علوية (MR)', 'بدون غرفة ماكينة (MRL)', 'غرفة ماكينة جانبية'],
  rails: ['سكك مسحوبة على البارد (Marazzi Italy)', 'سكك مشغولة (Machined)', 'سكك T70/T50', 'سكك T90/T75'],
  ropes: ['حبال صلب (Drako German)', 'حبال صلب (Italian)', 'حبال صلب (Chinese High Quality)'],
  safety: ['نظام باراشوت تدريجي (Progressive Safety Gear)', 'نظام باراشوت فوري (Instantaneous)', 'منظم سرعة (Overspeed Governor)'],
  emergency: ['نظام الطوارئ الأوتوماتيكي (ARD/UPS)', 'بطارية طوارئ للإضاءة والجرس', 'لا يوجد']
};
