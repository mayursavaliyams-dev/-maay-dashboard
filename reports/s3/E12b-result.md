# E12b પરિણામ (6/12-મહિના, 2025-11-24..2026-11-23, 247 સેશન)

સ્ટૉક PF = ખર્ચ પછી; option = અંદાજ (ESTIMATE). ગેટ: PF≥1.3, months≥70%, random p95 ઉપર. ફરી ટ્યૂનિંગ નહીં.

| ID | વ્યાખ્યા | n | win% | stock PF | opt PF (est) | random p95 | months+ | ગેટ ફેલ | verdict |
|---|---|---|---|---|---|---|---|---|---|
| E12-01 | STARTING 09:30-10:00 | 14969 | 45.6 | 0.97 | 0.78 | 0.94 | 38% | PF<1.3, months<70% | NO EDGE |
| E12-02 | STARTING + RVOL>=1.5 09:30-10:00 | 3815 | 46.2 | 1.09 | 0.92 | 0.96 | 77% | PF<1.3 | NO EDGE |
| E12-03 | RUNNING 09:30-10:00 | 4862 | 45.7 | 1.06 | 0.89 | 0.96 | 54% | PF<1.3, months<70% | NO EDGE |
| E12-04 | LATE STARTING RVOL>=3 hour 10 | 555 | 45.6 | 0.91 | 0.77 | 1.09 | 31% | PF<1.3, not>random p95, months<70% | NO EDGE |
| E12-05 | LATE STARTING RVOL>=3 hour 11 | 362 | 54.4 | 1.31 | 1.12 | 1.09 | 77% | - | PROMISING |
| E12-06 | LATE STARTING RVOL>=3 hour 12 | 250 | 50.0 | 1.10 | 0.96 | 1.06 | 77% | PF<1.3 | NO EDGE |
| E12-07 | LATE STARTING RVOL>=3 hour 13 | 211 | 45.0 | 0.78 | 0.72 | 1.10 | 38% | PF<1.3, not>random p95, months<70% | NO EDGE |
| E12-08 | LATE STARTING RVOL>=3 hour 14 | 183 | 48.6 | 1.35 | 1.33 | 1.03 | 46% | months<70% | NO EDGE |
| E12-09 | ONE-SIDE lane, news BEFORE | 1 | 100.0 | - | - | - | 100% | n<100, not>random p95 | NO EDGE |
| E12-10 | ONE-SIDE lane, news AFTER | 9 | 77.8 | 3.44 | 3.07 | 3.78 | 100% | n<100, not>random p95 | NO EDGE |
| E12-11 | ONE-SIDE lane, news NONE | 3488 | 47.9 | 1.18 | 0.98 | 0.97 | 75% | PF<1.3 | NO EDGE |
| E12-12 | LATE lane, news BEFORE | 0 | - | - | - | - | - | NO TRADES | NO TRADES |
| E12-13 | LATE lane, news AFTER | 0 | - | - | - | - | - | NO TRADES | NO TRADES |
| E12-14 | LATE lane, news NONE | 716 | 48.0 | 1.02 | 0.88 | 1.02 | 58% | PF<1.3, months<70% | NO EDGE |
| E12-15 | ONE-SIDE ALL | 6344 | 45.7 | 1.05 | 0.87 | 0.95 | 62% | PF<1.3, months<70% | NO EDGE |
| E12-16 | ONE-SIDE TOP10/day | 2447 | 45.6 | 1.08 | 0.92 | 0.99 | 69% | PF<1.3, months<70% | NO EDGE |
| E12-17 | LATE ALL | 1345 | 48.7 | 1.05 | 0.91 | 0.97 | 46% | PF<1.3, months<70% | NO EDGE |
| E12-18 | LATE TOP10/day | 1261 | 48.5 | 1.04 | 0.90 | 0.98 | 31% | PF<1.3, months<70% | NO EDGE |

ચેતવણી: 18 લેનમાંથી એક PROMISING = multiple-testing જોખમ; સાબિતી નથી. કોઈ strategy દાવો નથી.
સ્રોત: reports/s3/E12b-result.json
