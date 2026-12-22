# 2023 robot CAD for practice opponents

Five teams published full CHARGED UP assemblies. These files are references for the [practice fleet](../../src/2023/renderer/team/fleet.ts). The simulator still uses the lightweight [practice models](../../src/2023/renderer/trafficModel.ts). The teams on Carbon's scoreboard come from match recordings and seat assignments, independently of these designs.

| Team | Files | What to inspect |
| --- | --- | --- |
| [2930 · Rober](https://www.chiefdelphi.com/t/frc-2930-2023-charged-up-cad-and-code-release/438060) | [Stowed and deployed STEP, Parasolid and SolidWorks](https://drive.google.com/file/d/1-RHimUhgwWhFFx_4RxFLTzVEJa4CbHRZ/view) | Compare both elevator positions to locate the moving stages. The assembly includes a reference cone. Exclude it from the robot mesh. |
| [971 · DoffLE](https://www.spartanrobotics.org/cad) | [STEP](https://drive.google.com/file/d/1s7Z9-QYhedi_05lAbziwdVuUnUXy9ubw/view) · [Onshape](https://frc971.onshape.com/documents/db1b739c445de530fb406dc6/v/bc9815d549b9ffd9f7251ac8/e/e81d7e62d16fb20bf281c8e4) | Separate the arm links, upright assembly and wrist. Use the assembly axes to check hand position at full reach. |
| [2614 · MARVIN XVI](https://www.chiefdelphi.com/t/team-2614-mountaineer-area-robotics-2023-charged-up-cad-and-code-release/447504) | [STEP](https://drive.google.com/file/d/1U_zryCDepH0aryukYxKR7cUPktYBnQHz/view) | Track the carriage, single arm and intake independently. Keep the side omni wheels for the intake silhouette. |
| [3494 · AEGEAON](https://www.chiefdelphi.com/t/3494-frc-2023-charged-up-cad-release/447514) | [STEP archive](https://www.chiefdelphi.com/uploads/short-url/cqptOioWBpW3lXIaZJomwVn9ceK.zip) | The assembly contains the pivot and belt-driven wrist. The internal STP filename includes 2024, the year the team released its 2023 design. |
| [1561 · Duck N’ Cover V2](https://www.chiefdelphi.com/t/1561-cad-release-and-season-overview/436896) | [Final STEP archive](https://www.chiefdelphi.com/uploads/short-url/wcZ0YkOvnbq33bkLLqD6hK16Kk.zip) | A low pivoting cube shooter. For accurate matches, assign this design to a cube specialist and model the release trajectory. |

All six STEP files opened in Open Cascade with a single assembly root each. The linked releases did not identify an explicit redistribution license for the downloaded files. Keep source geometry in the ignored `cad/` directory and check permission before publishing derived models.

## First integration check

Start with Rober. Align the two models by the bumper frame and wheel contact plane. Compare corresponding subassembly transforms to find travel limits, then measure the gripper contact point in both poses. A pair of poses alone does not determine motion timing or motor limits.

Keep mesh preparation offline. Reuse repeated parts, omit internal fasteners, and combine static faces by material separately for the chassis and each moving stage. Check the rendered gripper against the simulated piece during pickup, scoring and replay seeks. Test all five opponents together with `node tools/render-benchmark.mjs` before and after changing geometry.
