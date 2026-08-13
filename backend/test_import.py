import sys
print("Python version:", sys.version)
try:
    import PIL
    print("PIL imported successfully from:", PIL.__file__)
    from PIL import Image
    print("PIL.Image imported successfully:", Image)
except Exception as e:
    import traceback
    traceback.print_exc()

print("Setting up Django...")
try:
    import django
    from django.conf import settings
    settings.configure()
    django.setup()
    from django.core.checks.images import check_image_library
    print("Django check results:", check_image_library(None))
except Exception as e:
    import traceback
    traceback.print_exc()
