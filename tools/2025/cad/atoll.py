"""Layout numbers that belong to Atoll, on top of base.py. Inches, robot frame."""

from base import *

ARM_X = D["arm"]["plane_x"]
PIVOT_Y, ARM_R, SKEW = D["arm"]["pivot_y"], D["arm"]["length"], D["arm"]["coral_axis_offset"]
PZ, HOME = D["joints"]["elevator"]["min"], D["joints"]["arm"]["home"]  # drawn at the bottom stop
LIFT = D["joints"]["elevator"]["home"] - PZ  # exported in the docked start pose
CORAL_D, CORAL_L = 4.5, 11.875
