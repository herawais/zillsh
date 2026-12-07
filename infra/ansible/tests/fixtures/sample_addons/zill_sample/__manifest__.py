{
    "name": "Zill sample",
    "summary": "Test fixture for Zill deployments",
    "version": "1.0",
    "license": "LGPL-3",
    "depends": ["base"],
    # Listed in the repository's requirements.txt: installing this module
    # proves the deploy installed them.
    "external_dependencies": {"python": ["tabulate"]},
    "installable": True,
}
